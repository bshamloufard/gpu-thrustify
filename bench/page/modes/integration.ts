import { Kind } from "../../../web/flight/actions";
import type { FlightModule } from "../../../web/flight/engine";
import { loadWeights } from "../../../web/flight/weights";
import type * as Runtime from "../../../web/gpu/gpu-crowd";
import { requestAppleAdapter } from "../gpu/device";
import { log } from "../session";
import { loadWasm, readState } from "../wasm";
import { RELEASE } from "../workloads";

const TICKS = 1200;
const START_PHASES = [0, 1, 2, 3];

export async function checkIntegration() {
  const weights = await loadWeights();
  await requestAppleAdapter();
  await compareWasm(weights);
  await compareRuntimes(weights);
}

async function compareWasm(weights: Float32Array<ArrayBuffer>) {
  const live = await loadWasm<FlightModule>("live", weights);
  const optimized = await loadWasm<FlightModule>("opt", weights);
  let mismatches = 0;
  for (let tick = 0; tick < TICKS; tick++) {
    const [expected, state] = [live, optimized].map((wasm) => {
      if (tick % 80 === 0) wasm.event(Kind.Throw, 1.5, -0.7, 0, 0);
      wasm.step(1);
      return readState(wasm).values;
    });
    if (!expected.every((value, i) => Number.isFinite(value) && Object.is(value, state[i]))) {
      mismatches++;
    }
  }
  await log("replay", { ticks: TICKS, mismatches });
  if (mismatches) throw new Error("Live Wasm replay changed");
}

async function compareRuntimes(weights: Float32Array<ArrayBuffer>) {
  const stock = await simulateSweeps("stock", weights);
  const fast = await simulateSweeps("fast", weights);
  for (const phase of START_PHASES) {
    const words = stock[phase];
    const different = words.filter((word, i) => word !== fast[phase][i]).length;
    await log("runtime", { phase, words: words.length, different });
    if (different) throw new Error("Production shader mismatch");
  }
}

/** Load a separate bundle to exercise the real build-time switch. */
async function simulateSweeps(bundle: string, weights: Float32Array<ArrayBuffer>) {
  const url = `./runtime-${bundle}.js`;
  const { GPUCrowd }: typeof Runtime = await import(url);
  let isLost = false;
  const crowd = await GPUCrowd.create(document.querySelector("canvas")!, weights, () => {
    isLost = true;
  });
  if (crowd.software) throw new Error("Software runtime");
  try {
    const states: Uint32Array[] = [];
    for (const phase of START_PHASES) {
      crowd.resetFailureGrid(RELEASE, phase);
      for (const ticks of [0, 1, 2, 3, 5, 7, 12, 11, 1159]) crowd.frame(ticks, 1);
      const { worlds, pilots } = await crowd.snapshot();
      const words = new Uint32Array(worlds.length + pilots.length);
      words.set(new Uint32Array(worlds.buffer));
      words.set(new Uint32Array(pilots.buffer), worlds.length);
      states.push(words);
    }
    if (isLost) throw new Error("GPU lost");
    return states;
  } finally {
    crowd.destroy();
  }
}
