import { Field, Kind, DT, PX, DEADLINE, view } from "../web/flight/engine";
import { parse, restore } from "../web/flight/replay";
import { FlightSession } from "../web/flight/session";
import { gestures } from "../web/play/gestures";
import binary from "../target/wasm32-unknown-unknown/release/thrustify.wasm";
import weights from "../models/pilot.bin";

const wasm = new WebAssembly.Instance(new WebAssembly.Module(binary)).exports;
new Uint8Array(wasm.memory.buffer, wasm.weights(), weights.length).set(weights);
const flight = new FlightSession(wasm, new Float32Array(Field.End));
const power = document.getElementById("power");
const effects = document.getElementById("effects");

let start;
power.addEventListener("pointerdown", (event) => {
  start = event.timeStamp;
});
function send(command, time = performance.now()) {
  const tick = Math.floor((time - start) / DT);
  flight.advance(Math.max(0, tick - flight.tick));
  flight.apply(command);
}
const control = gestures(power, effects, flight.state, send, () => {});
control.connect(wasm);

function replay(legacy) {
  const recording = flight.capture();
  if (legacy) {
    const last = recording.events.at(-1);
    recording.events[recording.events.length - 1] = [last[0], Kind.Release, 0, 0, 0, 0];
    delete recording.observed;
  }
  restore(wasm, parse(JSON.stringify(recording)));
  const [, , , vx, vy, spin] = view(wasm, wasm.read(), Field.End);
  let peak = 0;
  for (let tick = 0; tick < DEADLINE; tick++) {
    wasm.step(1);
    const [x, y] = view(wasm, wasm.read(), 2);
    peak = Math.max(peak, PX * Math.hypot(x, y));
  }
  return { peak, vx, vy, spin };
}

Object.assign(window, {
  reset: () => flight.reset(1280, 720),
  actions: () => flight.capture().events.map(([, kind]) => kind),
  replay,
  control,
});
