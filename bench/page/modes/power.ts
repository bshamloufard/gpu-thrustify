import { type Backend, type Backends, GPUBackend } from "../backends";
import { sleep } from "../clock";
import { epochSeconds, log, shuffle } from "../session";
import { Workload } from "../workloads";

const REPETITIONS = 3;
const DURATION_S = 5;
const WARMUP_S = 1.5;

type Task = { backend?: Backend; buttons: number; iterations: number };

const BLOCKS = [
  { buttons: 1, iterations: 512 },
  { buttons: 256, iterations: 32 },
  { buttons: 4096, iterations: 4 },
];
const IDLE: Task = { buttons: 0, iterations: 0 };

export async function measurePower({ selected }: Backends) {
  const tasks = selected.flatMap((backend) => BLOCKS.map((block) => ({ backend, ...block })));
  for (let rep = 0; rep < REPETITIONS; rep++) {
    for (const task of shuffle([...tasks, IDLE])) {
      const { backend, buttons } = task;
      const name = backend?.name ?? "idle";
      await backend?.reset(buttons, Workload.Combined);
      const window = await runContinuously(task);
      await log("energy", { name, n: buttons, rep, ...window }, `${name} ${buttons}`);
    }
  }
}

async function runContinuously({ backend, iterations }: Task) {
  const t0 = epochSeconds();
  let start = 0;
  let cycles = 0;
  while (epochSeconds() - t0 < DURATION_S) {
    if (!start && epochSeconds() - t0 > WARMUP_S) {
      start = epochSeconds();
      cycles = 0;
    }
    if (!backend) {
      await sleep(50);
      continue;
    }
    backend.run(Workload.Combined, iterations);
    if (backend instanceof GPUBackend) await backend.finished();
    cycles += iterations;
  }
  return { t0, start, end: epochSeconds(), cycles };
}
