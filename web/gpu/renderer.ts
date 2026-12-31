import { createBindGroup } from "./buffers";
import { createButtonTexture } from "./button-sprite";

export class Renderer {
  private readonly context: GPUCanvasContext;
  private readonly texture: GPUTextureView;
  private readonly sampler: GPUSampler;
  private readonly display: GPUBuffer;
  private bindGroup!: GPUBindGroup;
  private count = 0;
  private tiled = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPURenderPipeline,
    canvas: HTMLCanvasElement,
  ) {
    this.context = canvas.getContext("webgpu")!;
    this.context.configure({
      device,
      format: navigator.gpu.getPreferredCanvasFormat(),
      alphaMode: "premultiplied",
    });
    this.texture = createButtonTexture(device).createView();
    this.sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    this.display = device.createBuffer({
      size: 2 * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.UNIFORM,
    });
  }

  show(worlds: GPUBuffer, count: number, tiled = false) {
    this.count = count;
    this.tiled = tiled;
    this.bindGroup = createBindGroup(
      this.device,
      this.pipeline,
      { buffer: worlds },
      { buffer: this.display },
      this.texture,
      this.sampler,
    );
  }

  encode(encoder: GPUCommandEncoder, interpolation: number) {
    this.device.queue.writeBuffer(
      this.display,
      0,
      new Float32Array([interpolation, Number(this.tiled)]),
    );
    const view = this.context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(4, this.count);
    pass.end();
  }
}
