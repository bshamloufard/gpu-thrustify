import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { decode } from "./mirror.mjs";

const [, , bridge, path, split = "dev"] = process.argv;
let bytes;
let createTiny;
let pilot;
let decisions = 0;

function floats(offset, count) {
  return new Float32Array(instance.exports.memory.buffer, offset, count);
}

const { instance } = await WebAssembly.instantiate(readFileSync(bridge), {
  env: {
    fill(pointer, length) {
      if (bytes.length !== length) throw new Error("Incorrect buffer length");
      new Uint8Array(instance.exports.memory.buffer, pointer, length).set(bytes);
    },
    reset() {
      pilot = createTiny();
    },
    infer(pose, prior, output) {
      const command = pilot(floats(pose, 6), floats(prior, 8));
      if (command.length !== 8) throw new Error("Expected eight throttles");
      floats(output, 8).set(command);
      decisions++;
    },
    record(pointer, length) {
      const bytes = new Uint8Array(instance.exports.memory.buffer, pointer, length);
      process.stdout.write(Buffer.from(bytes));
      process.stdout.write("\n");
    },
  },
});

if (path === "--verify") {
  const files = process.argv.slice(4);
  for (const file of files) {
    bytes = gunzipSync(readFileSync(file));
    if (!instance.exports.verify(bytes.length)) throw new Error("Invalid replay " + file);
  }
  console.log("Verified", files.length, "failure tapes");
} else {
  const suite = ["dev", "validation", "stress", "factorial"].indexOf(split);
  if (suite < 0) throw new Error("Expected a public suite");
  if (path?.endsWith(".bin")) bytes = readFileSync(path);
  if (bytes && bytes.toString("ascii", 0, 2) !== "MG") {
    instance.exports.measure_full(bytes.length, suite);
  } else {
    const module = bytes
      ? decode(bytes)
      : await import(path ? pathToFileURL(path) : "../web/tiny.js");
    createTiny = module.default;
    instance.exports.measure(module.hz, suite);
    if (!path || process.argv[5] === "--count") console.log(decisions);
  }
}
