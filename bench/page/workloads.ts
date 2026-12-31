import type { World } from "../../web/gpu/layout";

/** Numbered like in src/benchmark.rs. */
export const enum Workload {
  Inference,
  Physics,
  Combined,
  Sweep,
  Verification,
  Playback,
}

export const OPERATIONS = [Workload.Inference, Workload.Physics, Workload.Combined];

export function isTrial(workload: Workload) {
  return workload === Workload.Sweep || workload === Workload.Verification;
}

export const BUTTON_COUNTS = Array.from({ length: 13 }, (_, power) => 2 ** power);
export const VIEWPORT = { width: 1366, height: 768 };

export const RELEASE: World = { x: 0, y: 0, vx: 2, vy: 1, angle: 0, spin: 0, ...VIEWPORT };

/** Offsets in what bench_read() returns for every button, after its pose and velocities. */
export const enum SnapshotWord {
  Command = 6,
  Memory = 14,
  Outcome = 46,
  Size = 47,
}

/** Offsets in what bench_poses() returns for every button, after its previous pose. */
export const enum PoseWord {
  X = 3,
  Y,
  Angle,
  Size,
}
