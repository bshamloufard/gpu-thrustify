import type { Point, Size } from "../geometry";
import type { EncodedAction } from "./actions";
import { assetUrl } from "./assets";
import { CraftState } from "./state";
import { DEADLINE_TICKS } from "./units";
import { loadWeights } from "./weights";

/** What src/browser.rs exports. Results are addresses in its memory. */
export type FlightModule = {
  memory: WebAssembly.Memory;
  weights(): number;
  init(width: number, height: number): void;
  event(...action: EncodedAction): void;
  aim(x: number, y: number, vx: number, vy: number): number;
  step(ticks: number): void;
  read(): number;
  packet(): number;
  crowd(count: number): void;
  scatter(index: number): void;
  crowd_step(ticks: number): number;
  trial(brokenJets: number): Verdict;
  race_start(x: number, y: number, vx: number, vy: number): void;
  compare_step(): void;
  fork(): void;
  replay(): number;
};

export const enum Verdict {
  Missed,
  Recovered,
  Possible,
  Impossible,
}

export type ShotPath = { points: Point[]; hits: boolean };

const POSES_LENGTH = 3 * (DEADLINE_TICKS + 1);

export function floats(module: FlightModule, address: number, length: number) {
  return new Float32Array(module.memory.buffer, address, length);
}

export class Engine {
  static async load() {
    const [{ instance }, weights] = await Promise.all([
      WebAssembly.instantiateStreaming(fetch(assetUrl("flight.wasm"))),
      loadWeights(),
    ]);
    return new Engine(instance.exports as FlightModule, weights);
  }

  constructor(
    readonly module: FlightModule,
    readonly weights: Float32Array<ArrayBuffer>,
  ) {
    floats(module, module.weights(), weights.length).set(weights);
  }

  start({ width, height }: Size) {
    this.module.init(width, height);
  }

  apply(action: EncodedAction) {
    this.module.event(...action);
  }

  step(ticks: number) {
    this.module.step(ticks);
  }

  /** The state lives in Wasm memory and changes with the next read. Copy what has to stay. */
  read() {
    return new CraftState(floats(this.module, this.module.read(), CraftState.LENGTH));
  }

  returnToRelease() {
    this.module.fork();
  }

  predictShot(from: Point, velocity: Point): ShotPath | undefined {
    const address = this.module.aim(from.x, from.y, velocity.x, velocity.y);
    if (!address) return;
    const [length, hits] = floats(this.module, address, 2);
    const coordinates = floats(this.module, address + 8, 2 * length);
    const points = Array.from({ length }, (_, tick) => {
      return { x: coordinates[2 * tick], y: coordinates[2 * tick + 1] };
    });
    return { points, hits: hits === 1 };
  }

  launchPoint(near: Point) {
    return this.predictShot(near, { x: 0, y: 0 })?.points[0];
  }

  startRace(from: Point, velocity: Point) {
    this.module.race_start(from.x, from.y, velocity.x, velocity.y);
  }

  stepWith(command: ArrayLike<number>) {
    floats(this.module, this.module.packet(), command.length).set(command);
    this.module.compare_step();
  }

  tryBrokenJets(brokenJets: number) {
    const verdict = this.module.trial(brokenJets);
    const address = this.module.replay();
    const poses = floats(this.module, address, POSES_LENGTH).slice();
    if (verdict !== Verdict.Possible) return { verdict, poses };
    const rescue = floats(this.module, address + poses.byteLength, POSES_LENGTH).slice();
    return { verdict, poses, rescue };
  }
}
