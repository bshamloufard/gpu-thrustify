import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as micro from "../models/micro.mjs";
import { decode } from "../training/mirror.mjs";

const bytes = readFileSync("models/mirror.bin");
assert.throws(() => decode(bytes.subarray(0, -1)));
for (const offset of [0, 2, 3, 4, 5]) {
  const invalid = Buffer.from(bytes);
  invalid[offset] = 0;
  assert.throws(() => decode(invalid));
}

const packets = JSON.parse(readFileSync(0, "utf8"));
const results = {};
for (const [name, pilot] of Object.entries({ micro, mirror: decode(bytes) })) {
  assert.equal(pilot.hz, 60);
  const act = pilot.default();
  const reflect = pilot.default();
  results[name] = packets.map(([pose, prior]) => {
    const [x, y, vx, vy, angle, spin] = pose;
    const left = act(pose, Float32Array.from(prior));
    const swapped = prior.map((_, i) => prior[i ^ 1]);
    const right = reflect([-x, y, -vx, vy, -angle, -spin], Float32Array.from(swapped));
    assert.equal(left.length, 8);
    for (const [i, value] of left.entries()) {
      assert.ok(value >= 0 && value <= 1);
      assert.equal(value, right[i ^ 1]);
    }
    return Array.from(left);
  });
}
console.log(JSON.stringify(results));
