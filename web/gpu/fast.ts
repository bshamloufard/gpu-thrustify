// Transpose only the gate matrices. Adjacent lanes then read adjacent words at each j.
// Keep the exact scalar accumulation order, biases, readout and initial state.
export function transpose(weights: Float32Array) {
  const out = weights.slice();
  for (const [base, cols] of [
    [1, 15],
    [1441, 32],
  ]) {
    for (let g = 0; g < 3; g++) {
      const offset = base + g * cols * 32;
      for (let i = 0; i < 32; i++)
        for (let j = 0; j < cols; j++) out[offset + j * 32 + i] = weights[offset + i * cols + j];
    }
  }
  return out;
}

export function transposeShader(code: string) {
  const packed = code
    .replace("INPUT_WEIGHTS + 15u * i + j", "INPUT_WEIGHTS + 32u * j + i")
    .replace("HIDDEN_WEIGHTS + 32u * i + j", "HIDDEN_WEIGHTS + 32u * j + i");
  if (packed.match(/32u \* j \+ i/g)?.length !== 2) throw Error("Unexpected GRU layout");
  return packed;
}

// Preserve every score sample and the two poses required for interpolation.
export const fusedKernel = `
override ticks: u32 = 4u;
@compute @workgroup_size(32)
fn fused(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var w = worlds[id.x];
    for (var j = 0u; j < ticks; j++) {
        w.lastPosition = position(w);
        w.lastAngle = w.angle;
        w.tick++;
        integrate(&w, id.x);
        sample(&w, id.x);
    }
    worlds[id.x] = w;
}
`;

// Never fuse across a decision boundary, including after a mid-period release.
export function stepCount(remaining: number, untilDecision: number): 1 | 2 | 4 {
  const available = Math.min(remaining, untilDecision);
  return available >= 4 ? 4 : available >= 2 ? 2 : 1;
}
