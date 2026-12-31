import { readFileSync } from "node:fs";

const MODULE = "target/wasm32-unknown-unknown/release/thrustify.wasm";
const INPUTS = 15 + 32;
const OUTPUTS = 8 + 32;

const { instance } = await WebAssembly.instantiate(readFileSync(MODULE));
const wasm = instance.exports;
const pilot = readFileSync(process.argv[2]);
new Uint8Array(wasm.memory.buffer, wasm.weights(), pilot.length).set(pilot);
wasm.init(800, 600);

const packet = new Float32Array(wasm.memory.buffer, wasm.packet(), INPUTS);
const inputs = new Float32Array(new Uint8Array(readFileSync(0)).buffer);
const samples = inputs.length / INPUTS;
const outputs = new Float32Array(samples * OUTPUTS);
for (let i = 0; i < samples; i++) {
  packet.set(inputs.subarray(i * INPUTS, (i + 1) * INPUTS));
  wasm.parity();
  outputs.set(packet.subarray(0, OUTPUTS), i * OUTPUTS);
}
process.stdout.write(Buffer.from(outputs.buffer));
