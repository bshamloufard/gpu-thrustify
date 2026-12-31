import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { decode } from "./mirror.mjs";

const SUITES = ["dev", "validation", "stress", "factorial"];

const [simulatorPath, pilotPath, ...options] = process.argv.slice(2);
let file;
let createPilot;
let pilot;
let decisions = 0;

const { instance } = await WebAssembly.instantiate(readFileSync(simulatorPath), {
  env: { fill, reset, infer, record },
});
const simulator = instance.exports;

if (pilotPath === "--verify") verifyTapes(options);
else await flySuite(...options);

function verifyTapes(paths) {
  for (const path of paths) {
    file = gunzipSync(readFileSync(path));
    if (!simulator.verify(file.length)) throw new Error("Invalid replay " + path);
  }
  console.log("Verified", paths.length, "failure tapes");
}

async function flySuite(suiteName, count) {
  const suite = SUITES.indexOf(suiteName);
  if (suite < 0) throw new Error("Expected a public suite");
  if (pilotPath.endsWith(".bin")) file = readFileSync(pilotPath);
  if (file && file.toString("ascii", 0, 2) !== "MG") {
    simulator.measure_full(file.length, suite);
    return;
  }
  const module = file ? decode(file) : await import(pathToFileURL(pilotPath));
  createPilot = module.default;
  simulator.measure(module.hz, suite);
  if (count === "--count") console.log(decisions);
}

function fill(pointer, length) {
  if (file.length !== length) throw new Error("Incorrect buffer length");
  new Uint8Array(simulator.memory.buffer, pointer, length).set(file);
}

function reset() {
  pilot = createPilot();
}

function infer(pose, lastCommand, output) {
  const command = pilot(floats(pose, 6), floats(lastCommand, 8));
  if (command.length !== 8) throw new Error("Expected eight throttles");
  floats(output, 8).set(command);
  decisions++;
}

function floats(pointer, count) {
  return new Float32Array(simulator.memory.buffer, pointer, count);
}

function record(pointer, length) {
  const line = new Uint8Array(simulator.memory.buffer, pointer, length);
  process.stdout.write(Buffer.from(line));
  process.stdout.write("\n");
}
