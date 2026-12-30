import { readFileSync } from "node:fs";
const { instance } = await WebAssembly.instantiate(
  readFileSync("target/wasm32-unknown-unknown/release/thrustify.wasm"),
);
const wasm = instance.exports;
new Uint8Array(wasm.memory.buffer, wasm.weights(), 20036).set(
  readFileSync(process.argv[2]),
);
wasm.init(800, 600);
const packet = new Float32Array(wasm.memory.buffer, wasm.packet(), 47);
const input = new Float32Array(new Uint8Array(readFileSync(0)).buffer);
const output = new Float32Array((input.length / 47) * 40);
for (let i = 0; i < input.length / 47; i++) {
  packet.set(input.subarray(i * 47, i * 47 + 47));
  wasm.parity();
  output.set(packet.subarray(0, 40), i * 40);
}
process.stdout.write(Buffer.from(output.buffer));
