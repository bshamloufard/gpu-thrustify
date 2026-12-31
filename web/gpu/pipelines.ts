import { assetUrl } from "../flight/assets";
import { FAST_BUILD, fusedAdvanceSource, transposeGateSource } from "./fast-build";

export type Pipelines = Awaited<ReturnType<typeof createPipelines>>;

export type Dispatch = {
  pipeline: GPUComputePipeline;
  bindGroup: GPUBindGroup;
  workgroups: number;
};

export async function createPipelines(device: GPUDevice) {
  const module = device.createShaderModule({ code: await loadShaders() });

  function compile(entryPoint: string, constants?: Record<string, number>) {
    return device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint, constants },
    });
  }
  async function compileFused(ticks: number) {
    return { ticks, pipeline: await compile("fused", { ticks }) };
  }

  const [decide, start, advance, draw, fusedAdvances] = await Promise.all([
    compile("decide"),
    compile("start"),
    compile("advance"),
    createDrawPipeline(device, module),
    Promise.all(FAST_BUILD ? [compileFused(4), compileFused(2)] : []),
  ]);
  return { decide, start, advance, draw, fusedAdvances };
}

export function dispatch(
  pass: GPUComputePassEncoder,
  { pipeline, bindGroup, workgroups }: Dispatch,
) {
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(workgroups);
}

async function loadShaders() {
  const [pilot, world, draw] = await Promise.all(["pilot", "world", "draw"].map(loadShader));
  if (!FAST_BUILD) return [pilot, world, draw].join("\n");
  return [transposeGateSource(pilot), world, draw, fusedAdvanceSource].join("\n");
}

export async function loadShader(name: string) {
  const response = await fetch(assetUrl(name + ".wgsl"));
  if (!response.ok) throw new Error("Failed to load " + name + ".wgsl");
  return response.text();
}

function createDrawPipeline(device: GPUDevice, module: GPUShaderModule) {
  const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const format = navigator.gpu.getPreferredCanvasFormat();
  return device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module, entryPoint: "vertex" },
    fragment: {
      module,
      entryPoint: "fragment",
      targets: [{ format, blend: { color: over, alpha: over } }],
    },
    primitive: { topology: "triangle-strip" },
  });
}
