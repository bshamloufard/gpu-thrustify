import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const ARCHIVE = "evidence/development/candidate.jsonl.gz";
const MODULE = "target/wasm32-unknown-unknown/release/examples/parity.wasm";

const flights = gunzipSync(readFileSync(ARCHIVE)).toString().trim().split("\n");
const nativeTicks = flights.map((flight) => JSON.parse(flight).outcome.settled ?? 0);

const { instance } = await WebAssembly.instantiate(readFileSync(MODULE));
const pointer = instance.exports.completion_ticks();
const wasmTicks = new Uint32Array(instance.exports.memory.buffer, pointer, flights.length);

const gaps = nativeTicks.map((ticks, i) => Math.abs(wasmTicks[i] - ticks));
const disputed = [...flights.keys()].filter((i) => !wasmTicks[i] !== !nativeTicks[i]);
console.log(
  JSON.stringify({
    cases: flights.length,
    disputed,
    exact: gaps.filter((gap) => gap === 0).length,
    maxGap: Math.max(...gaps),
  }),
);
if (disputed.length) process.exitCode = 1;
