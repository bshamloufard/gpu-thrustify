import { integration, early } from "./integration";
import { loadWeights, view, type Flight } from "../web/flight/engine";
import { type GPUWorld, tileMask } from "../web/gpu/layout";
import { create } from "./gpu";
import { interactive, frames } from "./render";

type Wasm = Flight & {
  bench_reset(n: number, masks: number): void;
  bench_run(kind: number, iterations: number): void;
  bench_read(): number;
  bench_packets(): number;
  bench_poses(): number;
};

const args = new URLSearchParams(location.search);
const [mode, ...remaining] = args.get("mode")!.split(",");
let seed = Number(args.get("seed"));
export const counts = Array.from({ length: 13 }, (_, i) => 2 ** i);
export const now = () => performance.now();
export const raf = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
export const wall = () => Date.now() / 1000;

export function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = Math.floor((seed / 2 ** 32) * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export async function log(type: string, data: object = {}, label = "") {
  const res = await fetch("/" + args.get("token"), {
    method: "POST",
    body: JSON.stringify({ type, mode, label, t: wall(), visible: !document.hidden, ...data }),
  });
  if (!res.ok) throw Error("Local results receiver failed");
  document.querySelector("p")!.textContent = "Thrustify · " + type + " " + label;
}

async function load(name: string, weights: Float32Array) {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(name + ".wasm"));
  const wasm = instance.exports as unknown as Wasm;
  view(wasm, wasm.weights(), weights.length).set(weights);
  wasm.init(1366, 768);
  return wasm;
}

export type Lab = Awaited<ReturnType<typeof setup>>;

async function setup() {
  const weights = await loadWeights();
  const cpu: Record<string, Wasm> = {};
  for (const name of ["wasm", "auto", "packed", "simd"]) cpu[name] = await load(name, weights);
  const [canvas, graphics] = document.querySelectorAll("canvas");
  const gpu = await create(graphics, weights);
  const variants = args.get("variants")?.split(",").filter(Boolean) ?? [];
  const selected = variants.length ? variants : ["wasm", "simd", "gpu", "gpu-pair"];
  await log("device", { gpu: gpu.info, selected, variants: gpu.variants });
  let active = "",
    count = 0;
  async function reset(name: string, n: number, kind: number) {
    active = name;
    count = n;
    const masks = kind === 3 || kind === 4;
    const w = cpu[name] ?? cpu.wasm;
    w.bench_reset(n, Number(masks));
    if (!cpu[name]) {
      // Use the same f32 positions and observations as the scalar reference.
      const states = view(w, w.bench_read(), n * 47);
      const worlds: GPUWorld[] = Array.from({ length: n }, (_, i) => {
        const [x, y, vx, vy, angle, spin] = states.subarray(i * 47, i * 47 + 6);
        return {
          x,
          y,
          vx,
          vy,
          angle,
          spin,
          width: 1366,
          height: 768,
          broken: masks ? tileMask(i) : 0,
        };
      });
      await gpu.prepare(name, worlds, view(w, w.bench_packets(), n * 47).slice());
    }
  }
  function run(kind: number, n: number, draw = false) {
    if (cpu[active]) cpu[active].bench_run(kind, n);
    else gpu.run(kind, n, draw);
  }
  async function snapshot() {
    const w = cpu[active];
    return w ? Array.from(view(w, w.bench_read(), count * 47)) : gpu.snapshot();
  }
  function poses() {
    const w = cpu[active];
    return view(w, w.bench_poses(), count * 6);
  }
  return { cpu, gpu, canvas, graphics, selected, reset, run, snapshot, poses };
}

async function parity(lab: Lab, names: string[]) {
  for (const [kind, iterations, n] of [
    [0, 1, 4096],
    [1, 1, 4096],
    [2, 1, 4096],
    [2, 60, 256],
    [3, 1200, 256],
    [4, 1, 256],
  ]) {
    let reference: number[] = [],
      gpuRef: number[] = [];
    for (const name of new Set(["wasm", ...names])) {
      if (kind === 4 && !lab.cpu[name]) continue;
      await lab.reset(name, n, kind);
      lab.run(kind, iterations);
      if (!lab.cpu[name]) await lab.gpu.done();
      const result = await lab.snapshot();
      if (!result.every(Number.isFinite) || result.length !== 47 * n)
        throw Error("Invalid result " + name);
      if (name === "wasm") reference = result;
      if (name === "gpu") gpuRef = result;
      const gpuDifferences =
        gpuRef.length && name.startsWith("gpu")
          ? result.filter((v, i) => !Object.is(v, gpuRef[i])).length
          : null;
      const max = [0, 0, 0],
        different: number[] = [],
        outcomes: number[] = [];
      let mismatches = 0;
      for (let i = 0; i < result.length; i++) {
        const field = i % 47;
        if (field === 46) {
          if (kind === 3 || kind === 4) {
            outcomes.push(result[i]);
            if (result[i] !== reference[i]) different.push(tileMask(Math.floor(i / 47)));
          }
        } else {
          const slot = field < 6 ? 0 : field < 14 ? 1 : 2;
          const delta = Math.abs(result[i] - reference[i]);
          max[slot] = Math.max(max[slot], delta);
          if (delta !== 0) mismatches++;
        }
      }
      await log(
        "parity",
        { name, kind, n, iterations, max, mismatches, gpuDifferences, different, outcomes },
        [name, kind, iterations].join(" "),
      );
    }
  }
}

type Case = { name: string; n: number; kind: number };
async function measure(lab: Lab, job: Case, serial: boolean) {
  const { name, n, kind } = job;
  const gpu = !lab.cpu[name];
  // Each block starts from the same seed. The serial GPU result includes a
  // completion fence per operation, throughput only one per block.
  const work = kind === 1 ? 131072 : 8192;
  const iterations =
    kind === 3
      ? 1200
      : kind === 4
        ? 1
        : serial
          ? Math.max(1, Math.min(32, Math.floor(4096 / n)))
          : Math.max(4, Math.min(kind === 1 ? 8192 : 2048, Math.ceil(work / n)));
  await lab.reset(name, n, kind);
  const start = now();
  if (serial) {
    for (let i = 0; i < iterations; i++) {
      lab.run(kind, 1);
      await lab.gpu.done();
    }
  } else {
    lab.run(kind, iterations);
    if (gpu) await lab.gpu.done();
  }
  const us = (now() - start) * 1000;
  return { ...job, iterations, serial, us };
}

// Repeat the exact short trajectories used by per-operation GPU fences.
// Reset outside each timed interval so coarse browser clocks can be averaged.
async function serialCpu(lab: Lab) {
  const jobs = lab.selected
    .filter((name) => lab.cpu[name])
    .flatMap((name) => counts.flatMap((n) => [0, 1, 2].map((kind) => ({ name, n, kind }))));
  for (let rep = -1; rep < 11; rep++) {
    const samples = [];
    for (const { name, n, kind } of shuffle(jobs)) {
      const w = lab.cpu[name];
      const steps = Math.max(1, Math.min(32, Math.floor(4096 / n)));
      const repeats = Math.max(1, Math.ceil((kind === 1 ? 8192 : 1024) / (n * steps)));
      let ms = 0;
      for (let j = 0; j < repeats; j++) {
        w.bench_reset(n, 0);
        const t = now();
        for (let i = 0; i < steps; i++) w.bench_run(kind, 1);
        ms += now() - t;
      }
      samples.push({
        name,
        n,
        kind,
        iterations: steps * repeats,
        repeats,
        serial: true,
        us: ms * 1000,
      });
    }
    await log("compute", { rep, samples }, String(rep));
  }
}

async function compute(lab: Lab, tune: boolean) {
  const names = tune ? [...Object.keys(lab.cpu), ...lab.gpu.variants] : lab.selected;
  await parity(lab, names);
  await log("overheads", await lab.gpu.overheads());
  const tasks: Case[] = [];
  for (const name of names) {
    for (const n of tune ? [256, 4096] : counts) {
      for (const kind of [0, 1, 2]) {
        if (
          tune &&
          ((kind === 0 && ["gpu-fused", "gpu-wide"].includes(name)) ||
            (kind === 1 && !["gpu", "gpu-wide", "wasm", "auto"].includes(name)))
        )
          continue;
        tasks.push({ name, n, kind });
      }
    }
    if (!tune) {
      tasks.push({ name, n: 256, kind: 3 });
      if (lab.cpu[name]) tasks.push({ name, n: 256, kind: 4 });
    }
  }
  for (let rep = -1; rep < (tune ? 7 : 11); rep++) {
    const samples = [];
    for (const task of shuffle(tasks)) {
      samples.push(await measure(lab, task, false));
      if (!tune && task.kind < 3 && !lab.cpu[task.name])
        samples.push(await measure(lab, task, true));
    }
    await log("compute", { rep, samples }, String(rep));
  }
}

// Recheck transposition and tick fusion on longer blocks after pipeline warmup.
async function confirmGPU(lab: Lab) {
  const jobs = ["gpu", "gpu-wide", "gpu-packed", "gpu-pair"].flatMap((name) =>
    [256, 4096].map((n) => ({ name, n, kind: n === 256 ? 3 : 2 })),
  );
  for (let rep = -1; rep < 15; rep++) {
    const samples = [];
    for (const job of shuffle(jobs)) {
      const { name, n, kind } = job;
      const iterations = kind === 3 ? 1200 : 32;
      await lab.reset(name, n, kind);
      const start = now();
      lab.run(kind, iterations);
      await lab.gpu.done();
      samples.push({ ...job, iterations, serial: false, us: (now() - start) * 1000 });
    }
    await log("compute", { rep, samples }, String(rep));
  }
}

async function power(lab: Lab) {
  for (let rep = 0; rep < 3; rep++) {
    const tasks = lab.selected.flatMap((name) => [1, 256, 4096].map((n) => ({ name, n })));
    for (const { name, n } of shuffle([...tasks, { name: "idle", n: 0 }])) {
      if (n) await lab.reset(name, n, 2);
      const batch = n === 1 ? 512 : n === 256 ? 32 : 4;
      const t0 = wall();
      let start = 0,
        cycles = 0;
      while (wall() - t0 < 5) {
        if (!start && wall() - t0 > 1.5) {
          start = wall();
          cycles = 0;
        }
        if (n) {
          lab.run(2, batch);
          if (!lab.cpu[name]) await lab.gpu.done();
          cycles += batch;
        } else await new Promise((r) => setTimeout(r, 50));
      }
      const end = wall();
      await log("energy", { name, n, rep, t0, start, end, cycles }, [name, n].join(" "));
    }
  }
}

async function main() {
  const gaps = [];
  let previous = await raf();
  for (let i = 0; i < 50; i++) {
    const t = await raf();
    gaps.push(t - previous);
    previous = t;
  }
  const gl = document.createElement("canvas").getContext("webgl2");
  const debug = gl?.getExtension("WEBGL_debug_renderer_info");
  await log("clock", {
    ua: navigator.userAgent,
    renderer: debug && gl?.getParameter(debug.UNMASKED_RENDERER_WEBGL),
    gaps,
    iso: crossOriginIsolated,
    dpr: devicePixelRatio,
  });
  if (mode === "ui") return interactive();
  if (mode === "integration") return integration();
  if (mode === "baseline") return early();
  const lab = await setup();
  try {
    if (mode === "confirm") await confirmGPU(lab);
    else if (mode === "serial") await serialCpu(lab);
    else if (mode === "power") await power(lab);
    else if (mode === "frames" || mode === "sustained")
      await frames(lab, gaps, mode === "sustained");
    else await compute(lab, mode === "tune");
  } finally {
    lab.gpu.destroy();
  }
}

main()
  .then(async () => {
    await log("done");
    if (remaining.length) {
      args.set("mode", remaining.join(","));
      location.replace("bench.html?" + args);
    }
  })
  .catch((e) => log("error", { error: String(e), stack: e.stack }));
