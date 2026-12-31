import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as micro from "../models/micro.mjs";
import { decode } from "../training/mirror.mjs";

const mirrorFile = readFileSync("models/mirror.bin");
checkInvalidFiles();
const packets = JSON.parse(readFileSync(0, "utf8"));
const commands = {
  micro: decideInSequence(micro),
  mirror: decideInSequence(decode(mirrorFile)),
};
console.log(JSON.stringify(commands));

function checkInvalidFiles() {
  assert.throws(() => decode(mirrorFile.subarray(0, -1)));
  for (const offset of [0, 2, 3, 4, 5]) {
    const invalid = Buffer.from(mirrorFile);
    invalid[offset] = 0;
    assert.throws(() => decode(invalid));
  }
}

/** Also checks that the mirrored inputs get exactly the mirrored commands. */
function decideInSequence(module) {
  assert.equal(module.hz, 60);
  const pilot = module.default();
  const mirroredPilot = module.default();
  return packets.map(([pose, lastCommand]) => {
    const [x, y, vx, vy, angle, spin] = pose;
    const mirroredPose = [-x, y, -vx, vy, -angle, -spin];
    const mirroredLastCommand = lastCommand.map((_, i) => lastCommand[i ^ 1]);
    const command = pilot(pose, Float32Array.from(lastCommand));
    const mirroredCommand = mirroredPilot(mirroredPose, Float32Array.from(mirroredLastCommand));
    assert.equal(command.length, 8);
    for (const [i, throttle] of command.entries()) {
      assert.ok(throttle >= 0 && throttle <= 1);
      assert.equal(throttle, mirroredCommand[i ^ 1]);
    }
    return Array.from(command);
  });
}
