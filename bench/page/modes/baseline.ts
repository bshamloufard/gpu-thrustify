import type { FlightModule } from "../../../web/flight/engine";
import { loadWeights } from "../../../web/flight/weights";
import { PilotWord } from "../../../web/gpu/layout";
import { log } from "../session";
import { loadWasm, readState, release } from "../wasm";

const WARMUPS = 2;
const REPETITIONS = 9;
const CALLS = 10_000;
const COSINE_INPUT = 5;

type SiteWasm = FlightModule & { parity(): void };

export async function measureBaseline() {
  const wasm = await loadWasm<SiteWasm>("flight", await loadWeights());
  const step4us = timeCalls(wasm, () => wasm.step(4));

  const state = readState(wasm);
  const packet = new Float32Array(PilotWord.Size);
  packet[COSINE_INPUT] = 1;
  packet.set(state.command, PilotWord.Command);
  packet.set(state.memory, PilotWord.Memory);
  const pilotWithPacketUs = timeCalls(wasm, () => {
    state.values.set(packet);
    wasm.parity();
  });
  await log("baseline", { step4us, pilotWithPacketUs });
}

function timeCalls(wasm: FlightModule, call: () => void) {
  const times = [];
  for (let i = -WARMUPS; i < REPETITIONS; i++) {
    release(wasm);
    const start = performance.now();
    for (let j = 0; j < CALLS; j++) call();
    const us = (performance.now() - start) / (CALLS / 1000);
    if (i >= 0) times.push(us);
  }
  return times;
}
