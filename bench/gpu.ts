import { transpose, transposeShader, fusedKernel, stepCount } from "../web/gpu/fast";
import { checkWeights, CONTROL_STEPS } from "../web/flight/engine";
import { type GPUWorld, BodyWord, PilotWord, pack } from "../web/gpu/layout";
import {
  bind,
  buttonTexture,
  createPipelines,
  read,
  shaderSource,
  storage,
} from "../web/gpu/resources";

// Isolate integrate() without scoring, observation generation, or a policy call.
// Fused steps retain every observation, contact test, score update and interpolation pose.
const extra = `
@compute @workgroup_size(32)
fn physics(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var w = worlds[id.x];
    w.tick++;
    integrate(&w, id.x);
    worlds[id.x] = w;
}

${fusedKernel}

@compute @workgroup_size(1)
fn noop() {}
`;

// Narrow model storage only. All accumulation and recurrent state remain f32.
function halfShader(code: string) {
  return (
    "enable f16;\n" +
    code
      .replace("weights: array<f32>", "weights: array<f16>")
      .replace(/weights\[([^\]]+)\]/g, "f32(weights[$1])")
  );
}

export async function create(canvas: HTMLCanvasElement, weights: Float32Array) {
  checkWeights(weights);
  if (weights[0] !== 60) throw Error("Expected the 60 Hz pilot");
  const adapter = await navigator.gpu?.requestAdapter({ forceFallbackAdapter: false });
  if (!adapter) throw Error("WebGPU unavailable");
  const { vendor, architecture, device: name, description, isFallbackAdapter } = adapter.info;
  const info = {
    vendor,
    architecture,
    name,
    description,
    isFallbackAdapter,
    features: Array.from(adapter.features).sort(),
  };
  if (
    isFallbackAdapter !== false ||
    vendor.toLowerCase() !== "apple" ||
    /swiftshader|llvmpipe|software|emulat/i.test(JSON.stringify(info))
  )
    throw Error("Rejected unverified Apple GPU " + JSON.stringify(info));

  const Half = (
    globalThis as typeof globalThis & {
      Float16Array?: new (data: Float32Array) => Uint16Array<ArrayBuffer>;
    }
  ).Float16Array;
  const half = adapter.features.has("shader-f16") && Half;
  const device = await adapter.requestDevice({ requiredFeatures: half ? ["shader-f16"] : [] });
  let fault: Error | undefined;
  device.addEventListener("uncapturederror", (event) => {
    fault = Error(event.error.message);
  });
  device.lost.then((e) => {
    if (e.reason !== "destroyed") fault = Error("GPU lost: " + e.message);
  });
  const { queue } = device;
  async function done() {
    await queue.onSubmittedWorkDone();
    if (fault) throw fault;
  }

  const context = canvas.getContext("webgpu");
  if (!context) throw Error("WebGPU canvas unavailable");
  context.configure({
    device,
    format: navigator.gpu.getPreferredCanvasFormat(),
    alphaMode: "premultiplied",
  });
  const [baseline, pilot, world] = await Promise.all([
    createPipelines(device),
    shaderSource("pilot"),
    shaderSource("world"),
  ]);
  const compile = (code: string) => {
    const module = device.createShaderModule({ code });
    return (entryPoint: string, constants: Record<string, number> = {}) =>
      device.createComputePipelineAsync({
        layout: "auto",
        compute: { module, entryPoint, constants },
      });
  };
  const common = compile(pilot + "\n" + world + extra);
  const wide = compile(
    pilot + "\n" + (world + extra).replaceAll("@workgroup_size(32)", "@workgroup_size(64)"),
  );
  const [physics, two, four, noop, wideAdvance, widePhysics, packed] = await Promise.all([
    common("physics"),
    common("fused", { ticks: 2 }),
    common("fused", { ticks: 4 }),
    common("noop"),
    wide("advance"),
    wide("physics"),
    compile(transposeShader(pilot))("decide"),
  ]);
  const base = {
    decide: baseline.decide,
    advance: baseline.advance,
    physics,
    lanes: 32,
    fuse: false,
    model: storage(device, weights.slice()),
  };
  const programs: Record<string, typeof base> = {
    gpu: base,
    "gpu-fused": { ...base, fuse: true },
    "gpu-wide": { ...base, advance: wideAdvance, physics: widePhysics, lanes: 64 },
    "gpu-packed": { ...base, decide: packed, model: storage(device, transpose(weights)) },
  };
  programs["gpu-pair"] = { ...programs["gpu-packed"], fuse: true };
  if (half) {
    try {
      const decide = await compile(halfShader(pilot))("decide");
      const padded = new Float32Array(weights.length + (weights.length % 2));
      padded.set(weights);
      const model = storage(device, new Float32Array(new half(padded).buffer));
      programs["gpu-f16"] = { ...base, decide, model };
    } catch (error) {
      Object.assign(info, { halfError: String(error) });
    }
  }

  const texture = buttonTexture(device).createView();
  const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const display = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM,
  });
  const normal = new Float32Array([1, 0]);
  const tiles = new Float32Array([1, 1]);
  let count = 0,
    tick = 0;
  let bodies: GPUBuffer, pilots: GPUBuffer;
  let active: typeof base;
  function bindSteps(program: typeof base) {
    const body = { buffer: bodies },
      history = { buffer: pilots };
    const step = (p: GPUComputePipeline) => ({
      pipeline: p,
      group: bind(device, p, history, body),
      groups: Math.ceil(count / program.lanes),
    });
    return {
      start: { ...step(baseline.start), groups: Math.ceil(count / 32) },
      decide: {
        pipeline: program.decide,
        group: bind(device, program.decide, history, { buffer: program.model }),
        groups: count,
      },
      advance: step(program.advance),
      physics: step(program.physics),
      two: step(two),
      four: step(four),
      draw: bind(device, baseline.draw, body, { buffer: display }, texture, sampler),
    };
  }
  let groups: ReturnType<typeof bindSteps>;

  async function prepare(variant: string, worlds: GPUWorld[], packets: Float32Array<ArrayBuffer>) {
    const program = programs[variant];
    if (!program || !worlds.length || packets.length !== worlds.length * PilotWord.Size)
      throw Error("Invalid GPU batch or variant " + variant);
    const packed = pack(worlds, weights);
    if (count !== worlds.length) {
      bodies?.destroy();
      pilots?.destroy();
      count = worlds.length;
      bodies = storage(device, packed.bodies);
      pilots = storage(device, packets);
      groups = bindSteps(program);
    } else {
      queue.writeBuffer(bodies, 0, packed.bodies);
      queue.writeBuffer(pilots, 0, packets);
      if (active !== program) groups = bindSteps(program);
    }
    active = program;
    tick = 0;
    await done();
  }

  function run(kind: number, n: number, draw = false) {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    const dispatch = (op: typeof groups.decide) => {
      pass.setPipeline(op.pipeline);
      pass.setBindGroup(0, op.group);
      pass.dispatchWorkgroups(op.groups);
    };
    if (kind === 0 || kind === 1) {
      const op = kind === 0 ? groups.decide : groups.physics;
      for (let i = 0; i < n; i++) dispatch(op);
    } else {
      let remaining = kind === 2 ? n * CONTROL_STEPS : n;
      while (remaining > 0) {
        if (tick === 0) dispatch(groups.start);
        const phase = tick % CONTROL_STEPS;
        if (phase === 0) dispatch(groups.decide);
        const ticks = active.fuse ? stepCount(remaining, CONTROL_STEPS - phase) : 1;
        dispatch(ticks === 4 ? groups.four : ticks === 2 ? groups.two : groups.advance);
        remaining -= ticks;
        tick += ticks;
      }
    }
    pass.end();
    if (draw) {
      queue.writeBuffer(display, 0, kind === 3 ? tiles : normal);
      const render = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context!.getCurrentTexture().createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: [0, 0, 0, 0],
          },
        ],
      });
      render.setPipeline(baseline.draw);
      render.setBindGroup(0, groups.draw);
      render.draw(4, count);
      render.end();
    }
    queue.submit([encoder.finish()]);
  }

  async function snapshot() {
    const [b, h] = await Promise.all([read(device, bodies), read(device, pilots)]);
    const state = new Float32Array(b),
      bits = new Uint32Array(b),
      history = new Float32Array(h);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const j = i * BodyWord.Size,
        k = i * PilotWord.Size;
      out.push(
        ...state.subarray(j, j + 6),
        ...history.subarray(k + PilotWord.Prior, k + PilotWord.Size),
        bits[j + BodyWord.Settled],
      );
    }
    if (!out.every(Number.isFinite)) throw Error("Non-finite GPU output");
    return out;
  }

  async function overheads() {
    const poseBytes = BodyWord.Size * 4;
    const slots = Array.from({ length: 2 }, () =>
      device.createBuffer({
        size: poseBytes + 32,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
    );
    const single = { x: 0, y: 0, vx: 2, vy: 1, angle: 0, spin: 0, width: 1366, height: 768 };
    await prepare("gpu", [single], pack([single], weights).pilots);
    async function copy(slot: GPUBuffer) {
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(bodies, 0, slot, 0, poseBytes);
      enc.copyBufferToBuffer(pilots, PilotWord.Prior * 4, slot, poseBytes, 32);
      queue.submit([enc.finish()]);
      await slot.mapAsync(GPUMapMode.READ);
      slot.getMappedRange().slice(0);
      slot.unmap();
    }
    const rows = [];
    for (let i = -5; i < 30; i++) {
      const t0 = performance.now();
      await done();
      const t1 = performance.now();
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(noop);
      pass.dispatchWorkgroups(1);
      pass.end();
      queue.submit([enc.finish()]);
      const t2 = performance.now();
      await done();
      const t3 = performance.now();
      run(0, 1);
      const t4 = performance.now();
      await done();
      const t5 = performance.now();
      await copy(slots[0]);
      const t6 = performance.now();
      await Promise.all(slots.map(copy));
      const t7 = performance.now();
      if (i >= 0)
        rows.push({
          idle: t1 - t0,
          noopSubmit: t2 - t1,
          noopComplete: t3 - t1,
          decisionSubmit: t4 - t3,
          decisionComplete: t5 - t3,
          read120B: t6 - t5,
          twoConcurrentReads: t7 - t6,
        });
    }
    for (const slot of slots) slot.destroy();
    return { unit: "ms", rows };
  }

  return {
    info,
    variants: Object.keys(programs),
    prepare,
    run,
    done,
    snapshot,
    overheads,
    destroy() {
      context.unconfigure();
      device.destroy();
    },
  };
}
