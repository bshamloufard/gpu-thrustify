import { DEADLINE } from "../flight/engine";
import type { GPUWorld } from "../gpu";

// Stable result codes returned by the Wasm trial export and used by the legend.
export const enum Result {
  Unresolved,
  Recovered,
  Loss,
  NoLift,
}

// Each track includes the initial (x, y, angle) and every interval endpoint.
export const TRACK_SIZE = (DEADLINE + 1) * 3;
export type Reply =
  | { original: number; world: GPUWorld }
  | { i: number; mask: number; result: Result }
  | { done: true }
  | { selected: number; result: Result; path: Float32Array }
  | { error: string };
