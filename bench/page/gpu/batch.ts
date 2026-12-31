import { TICKS_PER_DECISION } from "../../../web/flight/units";
import { createBindGroup, createStorageBuffer, readBuffer } from "../../../web/gpu/buffers";
import { packWorlds, PilotWord, type World, WorldWord } from "../../../web/gpu/layout";
import { type Dispatch, dispatch } from "../../../web/gpu/pipelines";
import { Renderer } from "../../../web/gpu/renderer";
import { SnapshotWord, Workload } from "../workloads";
import type { AppleGPU } from "./device";
import type { Pipelines, Variant } from "./pipelines";

export class GPUBatch {
  worlds!: GPUBuffer;
  pilots!: GPUBuffer;
  private buttons = 0;
  private tick = 0;
  private variant!: Variant;
  private bindings!: ReturnType<GPUBatch["bindBuffers"]>;
  private readonly renderer: Renderer;

  constructor(
    readonly gpu: AppleGPU,
    readonly pipelines: Pipelines,
    readonly weights: Float32Array,
  ) {
    const canvas = document.querySelector<HTMLCanvasElement>("#webgpu")!;
    this.renderer = new Renderer(gpu.device, pipelines.draw, canvas);
  }

  async reset(variant: Variant, worlds: World[], packedPilots: Float32Array<ArrayBuffer>) {
    const { device } = this.gpu;
    const packedWorlds = packWorlds(worlds);
    const isResized = worlds.length !== this.buttons;
    if (isResized) {
      this.worlds?.destroy();
      this.pilots?.destroy();
      this.worlds = createStorageBuffer(device, packedWorlds);
      this.pilots = createStorageBuffer(device, packedPilots);
      this.buttons = worlds.length;
      this.renderer.show(this.worlds, this.buttons);
    } else {
      device.queue.writeBuffer(this.worlds, 0, packedWorlds);
      device.queue.writeBuffer(this.pilots, 0, packedPilots);
    }
    if (isResized || variant !== this.variant) this.bindings = this.bindBuffers(variant);
    this.variant = variant;
    this.tick = 0;
    await this.gpu.finished();
  }

  run(workload: Workload, iterations: number) {
    const { device } = this.gpu;
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    if (workload === Workload.Inference || workload === Workload.Physics) {
      const { decide, physics } = this.bindings;
      const operation = workload === Workload.Inference ? decide : physics;
      for (let i = 0; i < iterations; i++) dispatch(pass, operation);
    } else {
      this.simulate(
        pass,
        workload === Workload.Combined ? iterations * TICKS_PER_DECISION : iterations,
      );
    }
    pass.end();
    if (workload === Workload.Playback) this.renderer.encode(encoder, 1);
    device.queue.submit([encoder.finish()]);
  }

  async snapshot() {
    const { device } = this.gpu;
    const [worldData, pilotData] = await Promise.all([
      readBuffer(device, this.worlds),
      readBuffer(device, this.pilots),
    ]);
    const states = new Float32Array(worldData);
    const settledTicks = new Uint32Array(worldData);
    const pilots = new Float32Array(pilotData);
    const snapshot = new Float32Array(this.buttons * SnapshotWord.Size);
    for (let i = 0; i < this.buttons; i++) {
      const world = i * WorldWord.Size;
      const pilot = i * PilotWord.Size;
      const words = snapshot.subarray(i * SnapshotWord.Size);
      words.set(states.subarray(world, world + SnapshotWord.Command));
      words.set(
        pilots.subarray(pilot + PilotWord.Command, pilot + PilotWord.Size),
        SnapshotWord.Command,
      );
      words[SnapshotWord.Outcome] = settledTicks[world + WorldWord.Settled];
    }
    return snapshot;
  }

  destroy() {
    this.gpu.device.destroy();
  }

  private bindBuffers(variant: Variant) {
    const { device } = this.gpu;
    const { start, twoTicks, fourTicks } = this.pipelines;
    const worlds = { buffer: this.worlds };
    const pilots = { buffer: this.pilots };
    const bindStep = (pipeline: GPUComputePipeline, workgroupSize: number): Dispatch => ({
      pipeline,
      bindGroup: createBindGroup(device, pipeline, pilots, worlds),
      workgroups: Math.ceil(this.buttons / workgroupSize),
    });
    return {
      start: bindStep(start, 32),
      decide: {
        pipeline: variant.decide,
        bindGroup: createBindGroup(device, variant.decide, pilots, { buffer: variant.weights }),
        workgroups: this.buttons,
      },
      physics: bindStep(variant.physics, variant.workgroupSize),
      advance: {
        1: bindStep(variant.advance, variant.workgroupSize),
        2: bindStep(twoTicks, variant.workgroupSize),
        4: bindStep(fourTicks, variant.workgroupSize),
      },
    };
  }

  private simulate(pass: GPUComputePassEncoder, ticks: number) {
    const { start, decide, advance } = this.bindings;
    const end = this.tick + ticks;
    while (this.tick < end) {
      if (this.tick === 0) dispatch(pass, start);
      const phase = this.tick % TICKS_PER_DECISION;
      if (phase === 0) dispatch(pass, decide);
      const available = Math.min(end - this.tick, TICKS_PER_DECISION - phase);
      const step = this.variant.fusesTicks ? largestStep(available) : 1;
      dispatch(pass, advance[step]);
      this.tick += step;
    }
  }
}

function largestStep(ticks: number) {
  if (ticks >= 4) return 4;
  return ticks >= 2 ? 2 : 1;
}
