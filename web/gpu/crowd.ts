import { element } from "../dom";
import type { Engine } from "../flight/engine";
import type { Flight } from "../flight/state";
import { BUTTON_WIDTH } from "../flight/units";
import { GPUCrowd } from "./gpu-crowd";
import type { World } from "./layout";
import { WasmCrowd } from "./wasm-crowd";

export class Crowd {
  readonly ready: Promise<void>;
  private readonly backendLabel = element("backend");
  private readonly gpuCanvas = element<HTMLCanvasElement>("crowd");
  private readonly wasmCrowd: WasmCrowd;
  private gpuCrowd?: GPUCrowd;
  private active?: GPUCrowd | WasmCrowd;

  constructor(
    engine: Engine,
    private readonly notify: (message: string) => void,
  ) {
    this.wasmCrowd = new WasmCrowd(engine.module);
    this.gpuCanvas.after(this.wasmCrowd.canvas);
    this.ready = this.connectGPU(engine.weights);
  }

  reset(count: number, flight: Flight) {
    this.clear();
    if (count === 1) return;
    const crowd = this.gpuCrowd ?? this.wasmCrowd;
    Object.assign(crowd.canvas, flight.size);
    crowd.canvas.hidden = false;
    crowd.reset(createCopies(count - 1, flight), flight.state.tick);
    this.backendLabel.textContent = crowd.name;
    this.active = crowd;
  }

  frame(ticks: number, interpolation: number) {
    this.active?.frame(ticks, interpolation);
  }

  private clear() {
    this.active = undefined;
    this.gpuCanvas.hidden = true;
    this.wasmCrowd.canvas.hidden = true;
    this.backendLabel.textContent = "Wasm";
  }

  private async connectGPU(weights: Float32Array<ArrayBuffer>) {
    try {
      const gpuCrowd = await GPUCrowd.create(this.gpuCanvas, weights, () => this.loseGPU());
      const acceptsSoftware = location.search.includes("gpu=1");
      if (gpuCrowd.software && !acceptsSoftware) gpuCrowd.destroy();
      else this.gpuCrowd = gpuCrowd;
    } catch {
      // Without WebGPU the copies fly in Wasm.
    }
  }

  private loseGPU() {
    this.gpuCrowd = undefined;
    if (!this.active) return;
    this.clear();
    this.notify("Graphics device lost. Copies cleared, main flight unaffected.");
  }
}

/** src/benchmark.rs draws the same random numbers in the same order. */
function createCopies(count: number, { size, state, load }: Flight): World[] {
  const { width, height } = size;
  const spanX = Math.max(0, width / BUTTON_WIDTH - 1.2);
  const spanY = Math.max(0, height / BUTTON_WIDTH - 1.2);
  let seed = 17;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  return Array.from({ length: count }, () => ({
    x: (random() - 0.5) * spanX,
    y: (random() - 0.5) * spanY,
    angle: random() * 6 - 3,
    spin: random() * 12 - 6,
    vx: random() * 6 - 3,
    vy: random() * 6 - 3,
    width,
    height,
    gravity: state.gravity,
    brokenJets: state.brokenJets,
    load,
    command: state.command,
    memory: state.memory,
  }));
}
