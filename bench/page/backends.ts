import { floats } from "../../web/flight/engine";
import { brokenJetsAt } from "../../web/flight/failure-grid";
import { loadWeights } from "../../web/flight/weights";
import { PilotWord, type World } from "../../web/gpu/layout";
import { GPUBatch } from "./gpu/batch";
import { AppleGPU, requestAppleAdapter } from "./gpu/device";
import { createBenchmarkPipelines, type Variant } from "./gpu/pipelines";
import { log, requestedBackends } from "./session";
import { type BenchmarkWasm, loadWasm } from "./wasm";
import { isTrial, PoseWord, SnapshotWord, VIEWPORT, Workload } from "./workloads";

const WASM_BUILDS = ["wasm", "auto", "packed", "simd"];
const SHIPPED = ["wasm", "simd", "gpu", "gpu-pair"];
const selectedNames = requestedBackends.length ? requestedBackends : SHIPPED;

export type Backend = WasmBackend | GPUBackend;

export class WasmBackend {
  private buttons = 0;
  private hasFailedJets = false;

  constructor(
    readonly name: string,
    readonly wasm: BenchmarkWasm,
  ) {}

  reset(buttons: number, workload: Workload) {
    this.buttons = buttons;
    this.hasFailedJets = isTrial(workload);
    this.wasm.bench_reset(buttons, this.hasFailedJets);
  }

  run(workload: Workload, iterations: number) {
    this.wasm.bench_run(workload, iterations);
  }

  snapshot() {
    return floats(this.wasm, this.wasm.bench_read(), this.buttons * SnapshotWord.Size).slice();
  }

  poses() {
    return floats(this.wasm, this.wasm.bench_poses(), this.buttons * PoseWord.Size);
  }

  worlds(): World[] {
    const snapshot = this.snapshot();
    return Array.from({ length: this.buttons }, (_, i) => {
      const [x, y, vx, vy, angle, spin] = snapshot.subarray(i * SnapshotWord.Size);
      const brokenJets = this.hasFailedJets ? brokenJetsAt(i) : 0;
      return { x, y, vx, vy, angle, spin, ...VIEWPORT, brokenJets };
    });
  }

  packedPilots() {
    return floats(this.wasm, this.wasm.bench_packets(), this.buttons * PilotWord.Size).slice();
  }
}

export class GPUBackend {
  constructor(
    readonly name: string,
    private readonly variant: Variant,
    private readonly batch: GPUBatch,
    private readonly scalar: WasmBackend,
  ) {}

  /** Start from the same 32-bit positions and observations as scalar Wasm. */
  async reset(buttons: number, workload: Workload) {
    this.scalar.reset(buttons, workload);
    await this.batch.reset(this.variant, this.scalar.worlds(), this.scalar.packedPilots());
  }

  run(workload: Workload, iterations: number) {
    this.batch.run(workload, iterations);
  }

  /** Unlike Wasm, the GPU is still working when run() returns. */
  finished() {
    return this.batch.gpu.finished();
  }

  snapshot() {
    return this.batch.snapshot();
  }
}

/** Only the CPU implements the complete verifier. */
export function supports(backend: Backend, workload: Workload) {
  return backend instanceof WasmBackend || workload !== Workload.Verification;
}

export class Backends {
  constructor(
    readonly all: Backend[],
    readonly batch: GPUBatch,
  ) {}

  get(name: string) {
    const match = this.all.find((backend) => backend.name === name);
    if (!match) throw new Error("Unknown backend " + name);
    return match;
  }

  get selected() {
    return selectedNames.map((name) => this.get(name));
  }
}

export async function loadBackends() {
  const weights = await loadWeights();
  if (weights[0] !== 60) throw new Error("Expected the 60 Hz pilot");
  const wasm: WasmBackend[] = [];
  for (const name of WASM_BUILDS) {
    wasm.push(new WasmBackend(name, await loadWasm(name, weights)));
  }
  const { adapter, info } = await requestAppleAdapter();
  const storesHalves = adapter.features.has("shader-f16") && "Float16Array" in globalThis;
  const requiredFeatures: GPUFeatureName[] = storesHalves ? ["shader-f16"] : [];
  const gpu = new AppleGPU(await adapter.requestDevice({ requiredFeatures }));
  const pipelines = await createBenchmarkPipelines(gpu.device, weights);
  const batch = new GPUBatch(gpu, pipelines, weights);
  const variants = Object.entries(pipelines.variants).map(
    ([name, variant]) => new GPUBackend(name, variant, batch, wasm[0]),
  );
  await log("device", {
    gpu: { ...info, halfError: pipelines.halfError },
    selected: selectedNames,
    variants: variants.map(({ name }) => name),
  });
  return new Backends([...wasm, ...variants], batch);
}
