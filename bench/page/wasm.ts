import { Kind } from "../../web/flight/actions";
import { type FlightModule, floats } from "../../web/flight/engine";
import { CraftState } from "../../web/flight/state";
import { RELEASE, VIEWPORT, type Workload } from "./workloads";

/** The website's module with the exports of the Cargo feature `bench`. */
export type BenchmarkWasm = FlightModule & {
  bench_reset(buttons: number, hasFailedJets: boolean): void;
  bench_run(workload: Workload, iterations: number): void;
  bench_read(): number;
  bench_packets(): number;
  bench_poses(): number;
};

export async function loadWasm<Exports extends FlightModule>(name: string, weights: Float32Array) {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(name + ".wasm"));
  const wasm = instance.exports as unknown as Exports;
  floats(wasm, wasm.weights(), weights.length).set(weights);
  wasm.init(VIEWPORT.width, VIEWPORT.height);
  return wasm;
}

export function release(wasm: FlightModule) {
  wasm.init(VIEWPORT.width, VIEWPORT.height);
  wasm.event(Kind.Throw, RELEASE.vx, RELEASE.vy, 0, 0);
}

export function readState(wasm: FlightModule) {
  return new CraftState(floats(wasm, wasm.read(), CraftState.LENGTH));
}
