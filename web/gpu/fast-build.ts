/** Set by build.mjs. The benchmark page and tests/gpu.js are built without it. */
declare const THRUSTIFY_FAST: boolean;
export const FAST_BUILD = typeof THRUSTIFY_FAST !== "undefined" && THRUSTIFY_FAST;

const GATES = 3;
const ROWS = 32;
const GATE_MATRICES = [
  { offset: 1, columns: 15 },
  { offset: 1441, columns: 32 },
];

/** Lets the 32 lanes of a workgroup, one per row, read adjacent words. */
export function transposeGateWeights(weights: Float32Array) {
  const transposed = weights.slice();
  for (const { offset, columns } of GATE_MATRICES) {
    for (let gate = 0; gate < GATES; gate++) {
      const start = offset + gate * columns * ROWS;
      for (let row = 0; row < ROWS; row++) {
        for (let column = 0; column < columns; column++) {
          transposed[start + column * ROWS + row] = weights[start + row * columns + column];
        }
      }
    }
  }
  return transposed;
}

export function transposeGateSource(pilotSource: string) {
  const transposed = pilotSource
    .replace("INPUT_WEIGHTS + INPUTS * i + j", "INPUT_WEIGHTS + MEMORY_CELLS * j + i")
    .replace("MEMORY_WEIGHTS + MEMORY_CELLS * i + j", "MEMORY_WEIGHTS + MEMORY_CELLS * j + i");
  const replaced = transposed.match(/MEMORY_CELLS \* j \+ i/g);
  if (replaced?.length !== 2) throw new Error("Unexpected GRU layout");
  return transposed;
}

export const fusedAdvanceSource = `
override ticks: u32 = 4u;
@compute @workgroup_size(32)
fn fused(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var world = worlds[id.x];
    for (var i = 0u; i < ticks; i++) {
        advanceOneTick(&world, id.x);
    }
    worlds[id.x] = world;
}
`;
