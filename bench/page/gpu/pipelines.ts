import { createStorageBuffer } from "../../../web/gpu/buffers";
import {
  fusedAdvanceSource,
  transposeGateSource,
  transposeGateWeights,
} from "../../../web/gpu/fast-build";
import { createPipelines, loadShader } from "../../../web/gpu/pipelines";

export type Variant = {
  decide: GPUComputePipeline;
  weights: GPUBuffer;
  advance: GPUComputePipeline;
  physics: GPUComputePipeline;
  workgroupSize: number;
  fusesTicks: boolean;
};

// physics() leaves out scores and observations.
const benchmarkShader = `
@compute @workgroup_size(32)
fn physics(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var world = worlds[id.x];
    world.tick++;
    integrate(&world, id.x);
    worlds[id.x] = world;
}

${fusedAdvanceSource}

@compute @workgroup_size(1)
fn noop() {}
`;

export type Pipelines = Awaited<ReturnType<typeof createBenchmarkPipelines>>;

export async function createBenchmarkPipelines(
  device: GPUDevice,
  weights: Float32Array<ArrayBuffer>,
) {
  const { start, decide, advance, draw } = await createPipelines(device);
  const pilot = await loadShader("pilot");
  const code = pilot + "\n" + (await loadShader("world")) + benchmarkShader;
  const original: Variant = {
    decide,
    weights: createStorageBuffer(device, weights),
    advance,
    physics: await compile(device, code, "physics"),
    workgroupSize: 32,
    fusesTicks: false,
  };
  const packed = await createPackedVariant(device, original, pilot, weights);
  const variants: Record<string, Variant> = {
    gpu: original,
    "gpu-fused": { ...original, fusesTicks: true },
    "gpu-wide": await createWideVariant(device, original, code),
    "gpu-packed": packed,
    "gpu-pair": { ...packed, fusesTicks: true },
  };
  let halfError: string | undefined;
  if (device.features.has("shader-f16")) {
    try {
      variants["gpu-f16"] = await createHalfVariant(device, original, pilot, weights);
    } catch (error) {
      halfError = String(error);
    }
  }
  return {
    start,
    draw,
    noop: await compile(device, code, "noop"),
    twoTicks: await compile(device, code, "fused", { ticks: 2 }),
    fourTicks: await compile(device, code, "fused", { ticks: 4 }),
    variants,
    halfError,
  };
}

async function createWideVariant(
  device: GPUDevice,
  original: Variant,
  code: string,
): Promise<Variant> {
  const wideCode = code.replaceAll("@workgroup_size(32)", "@workgroup_size(64)");
  return {
    ...original,
    advance: await compile(device, wideCode, "advance"),
    physics: await compile(device, wideCode, "physics"),
    workgroupSize: 64,
  };
}

async function createPackedVariant(
  device: GPUDevice,
  original: Variant,
  pilot: string,
  weights: Float32Array,
): Promise<Variant> {
  return {
    ...original,
    decide: await compile(device, transposeGateSource(pilot), "decide"),
    weights: createStorageBuffer(device, transposeGateWeights(weights)),
  };
}

async function createHalfVariant(
  device: GPUDevice,
  original: Variant,
  pilot: string,
  weights: Float32Array,
): Promise<Variant> {
  const code = pilot
    .replace("weights: array<f32>", "weights: array<f16>")
    .replace(/weights\[([^\]]+)\]/g, "f32(weights[$1])");
  const halves = new Float16Array(weights.length + (weights.length % 2));
  halves.set(weights);
  return {
    ...original,
    decide: await compile(device, "enable f16;\n" + code, "decide"),
    weights: createStorageBuffer(device, new Float32Array(halves.buffer)),
  };
}

function compile(
  device: GPUDevice,
  code: string,
  entryPoint: string,
  constants: Record<string, number> = {},
) {
  const module = device.createShaderModule({ code });
  return device.createComputePipelineAsync({
    layout: "auto",
    compute: { module, entryPoint, constants },
  });
}
