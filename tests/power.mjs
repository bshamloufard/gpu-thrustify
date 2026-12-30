// Compare the two recorded shot types through the site's actual Wasm exports.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { instance } = await WebAssembly.instantiate(
  readFileSync("dist/flight.wasm"),
);
const wasm = instance.exports;
const weights = readFileSync("dist/pilot.bin");
new Uint8Array(wasm.memory.buffer, wasm.weights(), weights.length).set(weights);

function peakDistance(kind, speed) {
  wasm.init(1280, 720);
  wasm.step(240);
  wasm.event(kind, -2.5, 0, speed, 0);
  let peak = 0;
  for (let tick = 0; tick < 6 * 240; tick++) {
    wasm.step(1);
    const [x, y] = new Float32Array(wasm.memory.buffer, wasm.read(), 2);
    peak = Math.max(peak, Math.hypot(x, y) * 144);
  }
  return peak;
}

const original = 7;
const sling = 9;
const before = peakDistance(original, 12);
const peaks = [3, 6, 9, 12].map((speed) => peakDistance(sling, speed));
assert.ok(Math.abs(before - 48.47) < 0.1);
assert.ok(peaks.every((p, i) => i === 0 || p > peaks[i - 1]));
assert.ok(peaks.at(-1) > 550);
assert.equal(peakDistance(sling, 24), peaks.at(-1));
console.log("Original full power (CSS px)", before.toFixed(2));
console.table(
  peaks.map((peak, i) => ({
    power: (i + 1) * 25 + "%",
    peakCSSpx: peak.toFixed(2),
  })),
);
