import { asset } from "../flight/assets";
import { PX } from "../flight/engine";
import { fusedKernel, transposeShader } from "./fast";

declare const THRUSTIFY_FAST: boolean;
const fast = typeof THRUSTIFY_FAST !== "undefined" && THRUSTIFY_FAST;

export function buttonSprite(scale: number) {
  const canvas = document.createElement("canvas");
  canvas.width = PX * scale;
  canvas.height = (PX / 3) * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.roundRect(0, 0, PX, PX / 3, 8);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.font = "500 16px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("Turn off AI", PX / 2, PX / 6);
  return canvas;
}

export function buttonTexture(device: GPUDevice) {
  const canvas = buttonSprite(2);
  const size = [canvas.width, canvas.height];
  const texture = device.createTexture({
    size,
    format: "rgba8unorm",
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture(
    { source: canvas },
    { texture, premultipliedAlpha: true },
    size,
  );
  return texture;
}

export async function shaderSource(name: string) {
  const response = await fetch(asset(name + ".wgsl"));
  if (!response.ok) throw new Error("Failed to load " + name + ".wgsl");
  return response.text();
}

export async function createPipelines(device: GPUDevice) {
  const source = await Promise.all(["pilot", "world", "draw"].map(shaderSource));
  if (fast) {
    source[0] = transposeShader(source[0]);
    source.push(fusedKernel);
  }
  const module = device.createShaderModule({ code: source.join("\n") });
  const compute = (entryPoint: string, constants: Record<string, number> = {}) =>
    device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint, constants },
    });
  const blend: GPUBlendComponent = {
    srcFactor: "one",
    dstFactor: "one-minus-src-alpha",
  };
  const [decide, start, advance, draw, fused] = await Promise.all([
    compute("decide"),
    compute("start"),
    compute("advance"),
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vertex" },
      fragment: {
        module,
        entryPoint: "fragment",
        targets: [
          {
            format: navigator.gpu.getPreferredCanvasFormat(),
            blend: { color: blend, alpha: blend },
          },
        ],
      },
      primitive: { topology: "triangle-strip" },
    }),
    fast
      ? Promise.all([compute("fused", { ticks: 2 }), compute("fused", { ticks: 4 })])
      : undefined,
  ]);
  return { decide, start, advance, draw, fused };
}

export type Pipelines = Awaited<ReturnType<typeof createPipelines>>;

export function bind(
  device: GPUDevice,
  pipeline: GPUComputePipeline | GPURenderPipeline,
  ...resources: GPUBindingResource[]
) {
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: resources.map((resource, binding) => ({ binding, resource })),
  });
}

export function storage(device: GPUDevice, data: Float32Array<ArrayBuffer>) {
  const buffer = device.createBuffer({
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
  });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
}

export async function read(device: GPUDevice, source: GPUBuffer) {
  const size = source.size;
  const result = device.createBuffer({
    size,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(source, 0, result, 0, size);
    device.queue.submit([encoder.finish()]);
    await result.mapAsync(GPUMapMode.READ);
    return result.getMappedRange().slice(0);
  } finally {
    result.destroy();
  }
}
