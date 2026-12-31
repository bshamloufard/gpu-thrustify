import { type Backend, type Backends, GPUBackend, supports, WasmBackend } from "../backends";
import { measureOverheads } from "../gpu/overheads";
import { checkParity } from "../parity";
import { log, shuffle } from "../session";
import { BUTTON_COUNTS, isTrial, OPERATIONS, Workload } from "../workloads";

const WARMUP_ROUNDS = 1;

type Task = { backend: Backend; buttons: number; workload: Workload; iterations?: number };
type Timing = { iterations: number; repeats?: number; serial: boolean; us: number };

export async function measureCore(backends: Backends) {
  const { selected } = backends;
  await checkParity(backends.get("wasm"), selected);
  await measureOverheads(backends.batch);
  const tasks = selected
    .flatMap((backend) => [
      ...operationTasks(backend, BUTTON_COUNTS),
      { backend, buttons: 256, workload: Workload.Sweep },
      { backend, buttons: 256, workload: Workload.Verification },
    ])
    .filter(({ backend, workload }) => supports(backend, workload));
  await measureRounds(11, tasks, async (task) => {
    const block = await measureBlock(task);
    if (task.backend instanceof WasmBackend || isTrial(task.workload)) return [block];
    return [block, await measureSerial(task)];
  });
}

export async function measureSerialWasm({ selected }: Backends) {
  const tasks = selected
    .filter((backend) => backend instanceof WasmBackend)
    .flatMap((backend) => operationTasks(backend, BUTTON_COUNTS));
  await measureRounds(11, tasks, async (task) => [await measureSerial(task)]);
}

export async function compareVariants(backends: Backends) {
  await checkParity(backends.get("wasm"), backends.all);
  await measureOverheads(backends.batch);
  const tasks = backends.all
    .flatMap((backend) => operationTasks(backend, [256, 4096]))
    .filter(isDistinct);
  await measureRounds(7, tasks, async (task) => [await measureBlock(task)]);
}

/** Some variants only change the other operations. */
function isDistinct({ backend, workload }: Task) {
  if (workload === Workload.Inference) return !["gpu-fused", "gpu-wide"].includes(backend.name);
  if (workload === Workload.Physics) {
    return ["wasm", "auto", "gpu", "gpu-wide"].includes(backend.name);
  }
  return true;
}

export async function confirmVariants(backends: Backends) {
  const tasks = ["gpu", "gpu-wide", "gpu-packed", "gpu-pair"].flatMap((name) => {
    const backend = backends.get(name);
    return [
      { backend, buttons: 256, workload: Workload.Sweep },
      { backend, buttons: 4096, workload: Workload.Combined, iterations: 32 },
    ];
  });
  await measureRounds(15, tasks, async (task) => [await measureBlock(task)]);
}

function operationTasks(backend: Backend, buttonCounts: number[]): Task[] {
  return buttonCounts.flatMap((buttons) =>
    OPERATIONS.map((workload) => ({ backend, buttons, workload })),
  );
}

async function measureRounds(
  rounds: number,
  tasks: Task[],
  measure: (task: Task) => Promise<Timing[]>,
) {
  for (let rep = -WARMUP_ROUNDS; rep < rounds; rep++) {
    const samples = [];
    for (const task of shuffle(tasks)) {
      const { backend, buttons, workload } = task;
      for (const timing of await measure(task)) {
        samples.push({ name: backend.name, n: buttons, kind: workload, ...timing });
      }
    }
    await log("compute", { rep, samples }, String(rep));
  }
}

async function measureBlock(task: Task) {
  const { backend, buttons, workload, iterations = blockIterations(task) } = task;
  await backend.reset(buttons, workload);
  const start = performance.now();
  backend.run(workload, iterations);
  if (backend instanceof GPUBackend) await backend.finished();
  const us = (performance.now() - start) * 1000;
  return { iterations, serial: false, us };
}

function blockIterations({ buttons, workload }: Task) {
  if (workload === Workload.Sweep) return 1200;
  if (workload === Workload.Verification) return 1;
  const [operations, highest] = workload === Workload.Physics ? [131072, 8192] : [8192, 2048];
  return Math.max(4, Math.min(highest, Math.ceil(operations / buttons)));
}

async function measureSerial({ backend, buttons, workload }: Task) {
  const iterations = Math.max(1, Math.min(32, Math.floor(4096 / buttons)));
  if (backend instanceof WasmBackend) return repeatRun(backend, buttons, workload, iterations);
  await backend.reset(buttons, workload);
  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    backend.run(workload, 1);
    await backend.finished();
  }
  const us = (performance.now() - start) * 1000;
  return { iterations, serial: true, us };
}

/** Browser clocks are too coarse for a single run. */
function repeatRun({ wasm }: WasmBackend, buttons: number, workload: Workload, iterations: number) {
  const operations = workload === Workload.Physics ? 8192 : 1024;
  const repeats = Math.max(1, Math.ceil(operations / (buttons * iterations)));
  let ms = 0;
  for (let i = 0; i < repeats; i++) {
    wasm.bench_reset(buttons, false);
    const start = performance.now();
    for (let j = 0; j < iterations; j++) wasm.bench_run(workload, 1);
    ms += performance.now() - start;
  }
  return { iterations: iterations * repeats, repeats, serial: true, us: ms * 1000 };
}
