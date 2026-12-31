import { TICKS_PER_SECOND } from "../../../web/flight/units";
import { type Backend, type Backends, GPUBackend, WasmBackend } from "../backends";
import { ButtonCanvas } from "../canvas";
import { nextFrame } from "../clock";
import { log, shuffle } from "../session";
import { BUTTON_COUNTS, Workload } from "../workloads";

const REPETITIONS = 3;
const WARMUP_FRAMES = 5;
const SLOWEST_120_HZ_DISPLAY = 105;

type Task = { backend?: Backend; buttons: number; hz: number };
type Frame = { ts: number; work: number; complete?: number };

export async function measureFrames({ selected }: Backends, displayHz: number) {
  const rates = displayHz > SLOWEST_120_HZ_DISPLAY ? [60, 120] : [60];
  const tasks = selected.flatMap((backend) =>
    rates.flatMap((hz) => BUTTON_COUNTS.map((buttons) => ({ backend, buttons, hz }))),
  );
  await recordTraces(tasks, displayHz, 0.65);
}

export async function measureSustainedFrames(backends: Backends, displayHz: number) {
  if (displayHz < SLOWEST_120_HZ_DISPLAY) {
    await log("unsupported", { hz: displayHz, requested: 120 });
    return;
  }
  const tasks: Task[] = [
    { buttons: 0, hz: 120 },
    { backend: backends.get("simd"), buttons: 1, hz: 120 },
  ];
  for (const buttons of [256, 512, 1024, 2048, 4096]) {
    tasks.push({ backend: backends.get("gpu-pair"), buttons, hz: 120 });
  }
  for (const buttons of [2048, 4096]) {
    tasks.push({ backend: backends.get("gpu"), buttons, hz: 120 });
  }
  await recordTraces(tasks, displayHz, 3);
}

async function recordTraces(tasks: Task[], displayHz: number, seconds: number) {
  const canvas = new ButtonCanvas();
  for (let rep = 0; rep < REPETITIONS; rep++) {
    for (const task of shuffle(tasks)) {
      const { backend, buttons, hz } = task;
      const name = backend?.name ?? "empty";
      const stride = displayHz > SLOWEST_120_HZ_DISPLAY && hz === 60 ? 2 : 1;
      const samples = await recordTrace(task, stride, Math.round(hz * seconds), canvas);
      await log(
        "frames",
        { name, n: buttons, rate: hz, rep, period: 1000 / hz, stride, samples },
        [rep, name, hz, buttons].join(" "),
      );
    }
  }
}

async function recordTrace(
  { backend, buttons, hz }: Task,
  stride: number,
  frameCount: number,
  canvas: ButtonCanvas,
) {
  const onGPU = backend instanceof GPUBackend;
  document.querySelector<HTMLCanvasElement>("#webgpu")!.hidden = !onGPU;
  canvas.element.hidden = onGPU;
  if (backend) await backend.reset(buttons, Workload.Playback);
  else canvas.draw(new Float32Array());

  const frames: Frame[] = [];
  const fences: Promise<void>[] = [];
  let ts = await nextFrame();
  for (let i = -WARMUP_FRAMES; i <= frameCount; i++) {
    for (let j = 0; j < stride; j++) ts = await nextFrame();
    const start = performance.now();
    backend?.run(Workload.Playback, TICKS_PER_SECOND / hz);
    if (backend instanceof WasmBackend) canvas.draw(backend.poses());
    const frame: Frame = { ts, work: performance.now() - start };
    if (onGPU) {
      const fence = backend.finished().then(() => {
        frame.complete = performance.now() - start;
      });
      fences.push(fence);
    }
    if (i >= 0) frames.push(frame);
  }
  await Promise.all(fences);
  return frames;
}
