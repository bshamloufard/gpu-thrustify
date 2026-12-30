// The binary contains the header followed by signed weights in PyTorch GRUCell order.
export function decode(bytes) {
  const [m, g, version, hz, width, scale] = bytes;
  const gates = 3 * width;
  const count = gates * (15 + width + 2) + 8 * (width + 1);
  if (
    m !== 77 ||
    g !== 71 ||
    version !== 1 ||
    hz !== 60 ||
    !width ||
    !scale ||
    bytes.length !== count + 6
  ) {
    throw new Error("Invalid mirrored GRU");
  }
  const packed = new Int8Array(bytes.buffer, bytes.byteOffset + 6, count);
  const weights = Float32Array.from(packed, (value) => value / scale);
  let offset = 0;
  function take(n) {
    const start = offset;
    offset += n;
    return weights.subarray(start, offset);
  }
  const input = take(gates * 15),
    recurrent = take(gates * width);
  const inputBias = take(gates),
    recurrentBias = take(gates);
  const output = take(width * 8),
    outputBias = take(8);

  function branch() {
    const h = new Float32Array(width);
    const x = new Float64Array(gates),
      r = new Float64Array(gates),
      logits = new Float64Array(8);
    return (obs) => {
      affine(x, obs, input, inputBias);
      affine(r, h, recurrent, recurrentBias);
      for (let i = 0; i < width; i++) {
        const reset = sigmoid(x[i] + r[i]);
        const keep = sigmoid(x[i + width] + r[i + width]);
        const candidate = Math.tanh(x[i + 2 * width] + reset * r[i + 2 * width]);
        h[i] = candidate * (1 - keep) + h[i] * keep;
      }
      affine(logits, h, output, outputBias);
      return logits;
    };
  }

  function create() {
    const left = branch(),
      right = branch();
    return ([x, y, u, v, angle, spin], previous) => {
      const a = Math.asinh(-x / 0.02),
        b = Math.asinh(-y / 0.02);
      const c = Math.asinh(u / 0.25),
        d = Math.asinh(v / 0.25);
      const s = Math.sin(angle),
        t = Math.cos(angle),
        w = Math.asinh(spin / 2);
      const l = left([a, b, c, d, s, t, w, ...previous]);
      const r = right([-a, b, -c, d, -s, t, -w, ...previous.map((_, i) => previous[i ^ 1])]);
      return l.map((value, i) => (1 + Math.tanh((value + r[i ^ 1]) / 2)) / 2);
    };
  }
  return { hz, default: create };
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}

function affine(output, input, weights, bias) {
  let k = 0;
  for (let i = 0; i < output.length; i++) {
    let sum = bias[i];
    for (const value of input) sum += weights[k++] * value;
    output[i] = sum;
  }
}
