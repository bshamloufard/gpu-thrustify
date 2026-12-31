/** Compares the two recorded kinds of shots through the site's own Wasm module. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Codes from web/flight/actions.ts. */
const LEGACY_SHOT = 7;
const SHOT = 9;
const TICKS_PER_SECOND = 240;
const BUTTON_WIDTH_PX = 144;

const { instance } = await WebAssembly.instantiate(readFileSync("dist/flight.wasm"));
const flight = instance.exports;
const weights = readFileSync("dist/pilot.bin");
const weightsAddress = flight.weights();
new Uint8Array(flight.memory.buffer, weightsAddress, weights.length).set(weights);

const legacyPeakPx = measurePeakPx(LEGACY_SHOT, 12);
const peaksPx = [3, 6, 9, 12].map((speed) => measurePeakPx(SHOT, speed));
assert.ok(Math.abs(legacyPeakPx - 48.47) < 0.1);
for (let i = 1; i < peaksPx.length; i++) assert.ok(peaksPx[i] > peaksPx[i - 1]);
assert.ok(peaksPx.at(-1) > 550);
assert.equal(measurePeakPx(SHOT, 24), peaksPx.at(-1));

console.log("Original full power (CSS px)", legacyPeakPx.toFixed(2));
console.table(
  peaksPx.map((peakPx, i) => ({ power: (i + 1) * 25 + "%", peakCSSpx: peakPx.toFixed(2) })),
);

function measurePeakPx(shotKind, speed) {
  flight.init(1280, 720);
  flight.step(TICKS_PER_SECOND);
  flight.event(shotKind, -2.5, 0, speed, 0);
  let peakPx = 0;
  for (let tick = 0; tick < 6 * TICKS_PER_SECOND; tick++) {
    flight.step(1);
    peakPx = Math.max(peakPx, readDistancePx());
  }
  return peakPx;
}

function readDistancePx() {
  const stateAddress = flight.read();
  const [x, y] = new Float32Array(flight.memory.buffer, stateAddress, 2);
  return Math.hypot(x, y) * BUTTON_WIDTH_PX;
}
