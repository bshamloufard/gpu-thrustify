import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const native = gunzipSync(
  readFileSync("evidence/development/candidate.jsonl.gz"),
)
  .toString()
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line).outcome.settled ?? 0);
const { instance } = await WebAssembly.instantiate(
  readFileSync("target/wasm32-unknown-unknown/release/examples/parity.wasm"),
);
const wasm = instance.exports;
const offset = wasm.completion_ticks();
const measured = new Uint32Array(wasm.memory.buffer, offset, native.length);
const gaps = native.map((tick, i) => Math.abs(measured[i] - tick));
const disputed = native.flatMap((tick, i) =>
  Boolean(measured[i]) !== Boolean(tick) ? [i] : [],
);
console.log(
  JSON.stringify({
    cases: native.length,
    disputed,
    exact: gaps.filter((x) => x === 0).length,
    maxGap: Math.max(...gaps),
  }),
);
if (disputed.length) process.exitCode = 1;
