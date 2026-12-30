import { HZ, checkWeights } from "../flight/engine";
import { stepCount, transpose } from "./fast";
import {
  type GPUWorld,
  BodyWord,
  PilotWord,
  COMMANDS,
  MASK_COUNT,
  tileMask,
  pack,
  readPose,
} from "./layout";
import { type Pipelines, bind, storage, read, createPipelines, buttonTexture } from "./resources";

// Keep software adapters available for reproducible browser tests.
export function canAnimate(gpu: GPUCrowd) {
  return !gpu.software || location.search.includes("gpu=1");
}

export async function createGPU(
  canvas: HTMLCanvasElement,
  weights: Float32Array,
  onLost: () => void,
): Promise<GPUCrowd> {
  checkWeights(weights);
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error("WebGPU unavailable");
  const device = await adapter.requestDevice();
  try {
    const pipelines = await createPipelines(device);
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("WebGPU canvas unavailable");
    context.configure({
      device,
      format: navigator.gpu.getPreferredCanvasFormat(),
      alphaMode: "premultiplied",
    });
    const gpu = new GPUCrowd(
      device,
      context,
      pipelines,
      weights,
      device.adapterInfo.isFallbackAdapter,
    );
    // Require a real dispatch before accepting the device.
    const probe = await gpu.decisions(new Float32Array(PilotWord.Size));
    if (!probe.every(Number.isFinite)) throw new Error("WebGPU pilot probe failed");
    device.lost.then((reason) => {
      if (reason.reason !== "destroyed") onLost();
    });
    return gpu;
  } catch (err) {
    device.destroy();
    throw err;
  }
}

interface Dispatch {
  pipeline: GPUComputePipeline;
  group: GPUBindGroup;
  count: number;
}

interface Batch {
  bodies: GPUBuffer;
  pilots: GPUBuffer;
  start: Dispatch;
  decide: Dispatch;
  advance: Dispatch;
  fused?: { two: Dispatch; four: Dispatch };
  draw: GPUBindGroup;
  count: number;
  phase: number;
  tick: number;
  displayedTick: number;
}

export class GPUCrowd {
  private readonly model: GPUBuffer;
  private readonly display: GPUBuffer;
  private readonly texture: GPUTexture;
  private readonly sampler: GPUSampler;
  private batch?: Batch;
  private readonly period: number;
  private readonly staging: GPUBuffer[] = [];
  private readonly displayValues = new Float32Array(2);

  constructor(
    private readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
    private readonly pipelines: Pipelines,
    private readonly weights: Float32Array,
    readonly software: boolean,
  ) {
    this.period = HZ / weights[0];
    this.model = storage(device, pipelines.fused ? transpose(weights) : new Float32Array(weights));
    this.display = device.createBuffer({
      size: 8,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM,
    });
    this.texture = buttonTexture(device);
    this.sampler = device.createSampler({
      minFilter: "linear",
      magFilter: "linear",
    });
  }

  reset(worlds: GPUWorld[], tiles = false) {
    if (!worlds.length || worlds.length > 512 || (tiles && worlds.length !== 1))
      throw new RangeError("Invalid number of worlds");
    const copies = tiles
      ? Array.from({ length: MASK_COUNT }, (_, i) => ({
          ...worlds[0],
          broken: tileMask(i),
        }))
      : worlds;
    const { device, pipelines } = this;
    const packed = pack(copies, this.weights);
    const bodies = storage(device, packed.bodies);
    const pilots = storage(device, packed.pilots);
    const body = { buffer: bodies };
    const pilot = { buffer: pilots };
    const physics = (pipeline: GPUComputePipeline): Dispatch => ({
      pipeline,
      group: bind(device, pipeline, pilot, body),
      count: Math.ceil(copies.length / 32),
    });
    this.displayValues[1] = Number(tiles);
    this.batch?.bodies.destroy();
    this.batch?.pilots.destroy();
    this.batch = {
      count: copies.length,
      phase: worlds[0].tick ?? 0,
      tick: 0,
      displayedTick: -1,
      bodies,
      pilots,
      start: physics(pipelines.start),
      decide: {
        pipeline: pipelines.decide,
        group: bind(device, pipelines.decide, pilot, { buffer: this.model }),
        count: copies.length,
      },
      advance: physics(pipelines.advance),
      fused: pipelines.fused && {
        two: physics(pipelines.fused[0]),
        four: physics(pipelines.fused[1]),
      },
      draw: bind(
        device,
        pipelines.draw,
        body,
        { buffer: this.display },
        this.texture.createView(),
        this.sampler,
      ),
    };
  }

  private get current(): Batch {
    if (!this.batch) throw new Error("Initialize the crowd before reading GPU state");
    return this.batch;
  }

  frame(steps: number, alpha: number, draw = true) {
    const { device, batch, period } = this;
    if (!batch) return;
    const { fused } = batch;
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    const dispatch = ({ pipeline, group, count }: Dispatch) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(count);
    };
    while (steps > 0) {
      if (batch.tick === 0) dispatch(batch.start);
      const phase = (batch.phase + batch.tick) % period;
      if (phase === 0) dispatch(batch.decide);
      const n = fused ? stepCount(steps, period - phase) : 1;
      dispatch(fused && n === 4 ? fused.four : fused && n === 2 ? fused.two : batch.advance);
      batch.tick += n;
      steps -= n;
    }
    pass.end();

    if (draw) this.draw(encoder, batch, alpha);
    device.queue.submit([encoder.finish()]);
  }

  private draw(encoder: GPUCommandEncoder, { count, draw }: Batch, alpha: number) {
    const { device, pipelines } = this;
    this.displayValues[0] = alpha;
    device.queue.writeBuffer(this.display, 0, this.displayValues);
    const render = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: [0, 0, 0, 0],
        },
      ],
    });
    render.setPipeline(pipelines.draw);
    render.setBindGroup(0, draw);
    render.draw(4, count);
    render.end();
  }

  /** Single-button benchmark only. Skip busy slots and discard stale mappings. */
  async samplePose() {
    const { device, batch } = this;
    if (batch?.count !== 1) throw new Error("Expected a single button");
    const { bodies, pilots } = batch;
    const bytes = COMMANDS * Float32Array.BYTES_PER_ELEMENT;
    const size = bodies.size + bytes;
    let slot = this.staging.find((buffer) => buffer.mapState === "unmapped");
    if (!slot) {
      if (this.staging.length >= 3) return null;
      slot = device.createBuffer({
        size,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      this.staging.push(slot);
    }
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(bodies, 0, slot, 0, bodies.size);
    encoder.copyBufferToBuffer(
      pilots,
      PilotWord.Prior * Float32Array.BYTES_PER_ELEMENT,
      slot,
      bodies.size,
      bytes,
    );
    device.queue.submit([encoder.finish()]);
    await slot.mapAsync(GPUMapMode.READ);
    const data = slot.getMappedRange().slice(0);
    slot.unmap();
    const pose = readPose(data);
    if (this.batch !== batch || pose.tick <= batch.displayedTick) return null;
    batch.displayedTick = pose.tick;
    return pose;
  }

  /** Explicit diagnostic snapshot. No host transfers during crowd playback. */
  async snapshot() {
    const [bodies, pilots] = await Promise.all([
      read(this.device, this.current.bodies),
      read(this.device, this.current.pilots),
    ]);
    return {
      bodies: new Float32Array(bodies),
      pilots: new Float32Array(pilots),
    };
  }

  async results() {
    const data = new Uint32Array(await read(this.device, this.current.bodies));
    return Array.from(
      { length: data.length / BodyWord.Size },
      (_, i) => data[i * BodyWord.Size + BodyWord.Settled],
    );
  }

  /** Compare raw 15-input, 32-memory packets without access to any world data. */
  async decisions(packets: Float32Array<ArrayBuffer>) {
    if (!packets.length || packets.length % PilotWord.Size)
      throw new RangeError("Expected complete pilot packets");
    const {
      device,
      pipelines: { decide },
    } = this;
    const buffer = storage(device, packets);
    try {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(decide);
      pass.setBindGroup(0, bind(device, decide, { buffer }, { buffer: this.model }));
      pass.dispatchWorkgroups(packets.length / PilotWord.Size);
      pass.end();
      device.queue.submit([encoder.finish()]);
      return new Float32Array(await read(device, buffer));
    } finally {
      buffer.destroy();
    }
  }

  destroy() {
    this.context.unconfigure();
    this.device.destroy();
  }
}
