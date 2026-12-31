import { brokenJetsAt } from "../../web/flight/failure-grid";
import { type Backend, GPUBackend, supports } from "./backends";
import { log } from "./session";
import { isTrial, SnapshotWord, Workload } from "./workloads";

const CHECKS = [
  { workload: Workload.Inference, iterations: 1, buttons: 4096 },
  { workload: Workload.Physics, iterations: 1, buttons: 4096 },
  { workload: Workload.Combined, iterations: 1, buttons: 4096 },
  { workload: Workload.Combined, iterations: 60, buttons: 256 },
  { workload: Workload.Sweep, iterations: 1200, buttons: 256 },
  { workload: Workload.Verification, iterations: 1, buttons: 256 },
];

type Check = (typeof CHECKS)[number];

const PART_ENDS = [SnapshotWord.Command, SnapshotWord.Memory, SnapshotWord.Outcome];

export async function checkParity(scalar: Backend, backends: Backend[]) {
  for (const check of CHECKS) {
    const snapshots = new Map<string, Float32Array>();
    for (const backend of new Set([scalar, ...backends])) {
      if (!supports(backend, check.workload)) continue;
      const snapshot = await simulate(backend, check);
      snapshots.set(backend.name, snapshot);
      const original = backend instanceof GPUBackend ? snapshots.get("gpu") : undefined;
      await logDeviations(backend.name, check, snapshot, snapshots.get(scalar.name)!, original);
    }
  }
}

async function simulate(backend: Backend, { workload, iterations, buttons }: Check) {
  await backend.reset(buttons, workload);
  backend.run(workload, iterations);
  if (backend instanceof GPUBackend) await backend.finished();
  const snapshot = await backend.snapshot();
  if (!snapshot.every(Number.isFinite)) throw new Error("Invalid result " + backend.name);
  return snapshot;
}

async function logDeviations(
  name: string,
  { workload, iterations, buttons }: Check,
  snapshot: Float32Array,
  scalar: Float32Array,
  original?: Float32Array,
) {
  const outcomes = isTrial(workload) ? readOutcomes(snapshot) : [];
  const expected = readOutcomes(scalar);
  const different: number[] = [];
  outcomes.forEach((outcome, i) => {
    if (outcome !== expected[i]) different.push(brokenJetsAt(i));
  });
  await log(
    "parity",
    {
      name,
      kind: workload,
      n: buttons,
      iterations,
      ...compareStates(snapshot, scalar),
      gpuDifferences: original ? countDifferences(snapshot, original) : null,
      different,
      outcomes,
    },
    `${name} ${workload} ${iterations}`,
  );
}

function compareStates(snapshot: Float32Array, scalar: Float32Array) {
  const max = [0, 0, 0];
  let mismatches = 0;
  snapshot.forEach((value, i) => {
    const part = PART_ENDS.findIndex((end) => i % SnapshotWord.Size < end);
    if (part < 0) return;
    const deviation = Math.abs(value - scalar[i]);
    max[part] = Math.max(max[part], deviation);
    if (deviation !== 0) mismatches++;
  });
  return { max, mismatches };
}

function countDifferences(snapshot: Float32Array, original: Float32Array) {
  return snapshot.filter((value, i) => !Object.is(value, original[i])).length;
}

function readOutcomes(snapshot: Float32Array) {
  return Array.from(snapshot.filter((_, i) => i % SnapshotWord.Size === SnapshotWord.Outcome));
}
