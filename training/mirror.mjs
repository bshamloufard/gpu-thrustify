const OBSERVATIONS = 15;
const JETS = 8;
const HEADER_BYTES = 6;

/** Turns models/mirror.bin into a module like models/micro.mjs. */
export function decode(bytes) {
  const [m, g, version, hz, width, scale] = bytes;
  const gates = 3 * width;
  const weightCount = gates * (OBSERVATIONS + width + 2) + JETS * (width + 1);
  if (
    String.fromCharCode(m, g) !== "MG" ||
    version !== 1 ||
    hz !== 60 ||
    !width ||
    !scale ||
    bytes.length !== HEADER_BYTES + weightCount
  ) {
    throw new Error("Invalid mirrored GRU");
  }
  let offset = HEADER_BYTES;
  function read(count) {
    const integers = new Int8Array(bytes.buffer, bytes.byteOffset + offset, count);
    offset += count;
    return Float32Array.from(integers, (value) => value / scale);
  }
  // PyTorch stores the weights of both GRU layers before their biases.
  const inputWeights = read(gates * OBSERVATIONS);
  const recurrentWeights = read(gates * width);
  const network = {
    width,
    input: { weights: inputWeights, bias: read(gates) },
    recurrent: { weights: recurrentWeights, bias: read(gates) },
    output: { weights: read(JETS * width), bias: read(JETS) },
  };
  return { hz, default: () => createPilot(network) };
}

/** Averages the logits for the button and for its mirror image. */
function createPilot(network) {
  const original = new Gru(network);
  const mirrored = new Gru(network);
  return (pose, lastCommand) => {
    const [x, y, vx, vy, angle, spin] = pose;
    const mirroredPose = [-x, y, -vx, vy, -angle, -spin];
    const mirroredLastCommand = lastCommand.map((_, i) => lastCommand[i ^ 1]);
    const logits = original.advance(observe(pose, lastCommand));
    const mirroredLogits = mirrored.advance(observe(mirroredPose, mirroredLastCommand));
    return logits.map((value, i) => (1 + Math.tanh((value + mirroredLogits[i ^ 1]) / 2)) / 2);
  };
}

function observe([x, y, vx, vy, angle, spin], lastCommand) {
  return [
    Math.asinh(-x / 0.02),
    Math.asinh(-y / 0.02),
    Math.asinh(vx / 0.25),
    Math.asinh(vy / 0.25),
    Math.sin(angle),
    Math.cos(angle),
    Math.asinh(spin / 2),
    ...lastCommand,
  ];
}

class Gru {
  constructor(network) {
    this.network = network;
    this.memory = new Float32Array(network.width);
  }

  advance(observation) {
    const { width, input, recurrent, output } = this.network;
    const x = affine(input, observation);
    const h = affine(recurrent, this.memory);
    for (let i = 0; i < width; i++) {
      const reset = sigmoid(x[i] + h[i]);
      const keep = sigmoid(x[i + width] + h[i + width]);
      const candidate = Math.tanh(x[i + 2 * width] + reset * h[i + 2 * width]);
      this.memory[i] = candidate * (1 - keep) + this.memory[i] * keep;
    }
    return affine(output, this.memory);
  }
}

function affine({ weights, bias }, input) {
  const output = Float64Array.from(bias);
  let k = 0;
  for (let row = 0; row < output.length; row++) {
    for (const value of input) output[row] += weights[k++] * value;
  }
  return output;
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}
