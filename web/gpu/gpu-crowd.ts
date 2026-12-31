import { TILE_COUNT, brokenJetsAt } from "../flight/failure-grid";
import { TICKS_PER_SECOND } from "../flight/units";
import { createBindGroup, createStorageBuffer, readBuffer } from "./buffers";
import { FAST_BUILD, transposeGateWeights } from "./fast-build";
import { packPilots, packWorlds, PilotWord, type World } from "./layout";
import { createPipelines, type Dispatch, dispatch, type Pipelines } from "./pipelines";
import { Renderer } from "./renderer";

/** `@workgroup_size` of the entry points in world.wgsl. */
const WORLDS_PER_WORKGROUP = 32;

type Batch = {
  worlds: GPUBuffer;
  pilots: GPUBuffer;
  decide: Dispatch;
  advances: (Dispatch & { ticks: number })[];
  tick: number;
};

export class GPUCrowd {
  readonly software: boolean;
  private readonly ticksPerDecision: number;
  private readonly model: GPUBuffer;
  private readonly renderer: Renderer;
  private batch?: Batch;

  static async create(
    canvas: HTMLCanvasElement,
    weights: Float32Array<ArrayBuffer>,
    onLost: () => void,
  ) {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error("WebGPU unavailable");
    const device = await adapter.requestDevice();
    try {
      const crowd = new GPUCrowd(canvas, device, await createPipelines(device), weights);
      // Only a real dispatch shows that the device works.
      const probe = await crowd.decide(new Float32Array(PilotWord.Size));
      if (!probe.every(Number.isFinite)) throw new Error("WebGPU pilot probe failed");
      device.lost.then(({ reason }) => {
        if (reason !== "destroyed") onLost();
      });
      return crowd;
    } catch (error) {
      device.destroy();
      throw error;
    }
  }

  private constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly device: GPUDevice,
    private readonly pipelines: Pipelines,
    private readonly weights: Float32Array<ArrayBuffer>,
  ) {
    const [decisionsPerSecond] = weights;
    this.ticksPerDecision = TICKS_PER_SECOND / decisionsPerSecond;
    this.software = device.adapterInfo.isFallbackAdapter;
    this.model = createStorageBuffer(device, FAST_BUILD ? transposeGateWeights(weights) : weights);
    this.renderer = new Renderer(device, pipelines.draw, canvas);
  }

  get name() {
    return this.software ? "WebGPU · software" : "WebGPU";
  }

  reset(worlds: World[], startTick = 0, tiled = false) {
    this.batch?.worlds.destroy();
    this.batch?.pilots.destroy();
    const { device, pipelines } = this;
    const worldBuffer = createStorageBuffer(device, packWorlds(worlds));
    const pilotBuffer = createStorageBuffer(device, packPilots(worlds, this.weights));

    function bindPhysics(pipeline: GPUComputePipeline): Dispatch {
      const buffers = [{ buffer: pilotBuffer }, { buffer: worldBuffer }];
      return {
        pipeline,
        bindGroup: createBindGroup(device, pipeline, ...buffers),
        workgroups: Math.ceil(worlds.length / WORLDS_PER_WORKGROUP),
      };
    }

    const advances = [...pipelines.fusedAdvances, { ticks: 1, pipeline: pipelines.advance }];
    this.batch = {
      worlds: worldBuffer,
      pilots: pilotBuffer,
      decide: this.bindDecision(pilotBuffer, worlds.length),
      advances: advances.map(({ ticks, pipeline }) => ({ ticks, ...bindPhysics(pipeline) })),
      tick: startTick,
    };
    this.submit(bindPhysics(pipelines.start));
    this.renderer.show(worldBuffer, worlds.length, tiled);
  }

  resetFailureGrid(world: World, startTick = 0) {
    const worlds = Array.from({ length: TILE_COUNT }, (_, i) => ({
      ...world,
      brokenJets: brokenJetsAt(i),
    }));
    this.reset(worlds, startTick, true);
  }

  frame(ticks: number, interpolation: number) {
    const encoder = this.device.createCommandEncoder();
    this.encodeTicks(encoder, ticks);
    this.renderer.encode(encoder, interpolation);
    this.device.queue.submit([encoder.finish()]);
  }

  async decide(packedPilots: Float32Array<ArrayBuffer>) {
    const pilots = createStorageBuffer(this.device, packedPilots);
    this.submit(this.bindDecision(pilots, packedPilots.length / PilotWord.Size));
    const decided = new Float32Array(await readBuffer(this.device, pilots));
    pilots.destroy();
    return decided;
  }

  async snapshot() {
    const { worlds, pilots } = this.batch!;
    const [worldData, pilotData] = await Promise.all([
      readBuffer(this.device, worlds),
      readBuffer(this.device, pilots),
    ]);
    return { worlds: new Float32Array(worldData), pilots: new Float32Array(pilotData) };
  }

  destroy() {
    this.device.destroy();
  }

  private bindDecision(pilots: GPUBuffer, count: number): Dispatch {
    const { device, model } = this;
    const pipeline = this.pipelines.decide;
    const bindGroup = createBindGroup(device, pipeline, { buffer: pilots }, { buffer: model });
    return { pipeline, bindGroup, workgroups: count };
  }

  private encodeTicks(encoder: GPUCommandEncoder, ticks: number) {
    const batch = this.batch!;
    const pass = encoder.beginComputePass();
    while (ticks > 0) {
      const sinceDecision = batch.tick % this.ticksPerDecision;
      if (sinceDecision === 0) dispatch(pass, batch.decide);
      const maxTicks = Math.min(ticks, this.ticksPerDecision - sinceDecision);
      const advance = batch.advances.find((fused) => fused.ticks <= maxTicks)!;
      dispatch(pass, advance);
      batch.tick += advance.ticks;
      ticks -= advance.ticks;
    }
    pass.end();
  }

  private submit(work: Dispatch) {
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    dispatch(pass, work);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}
