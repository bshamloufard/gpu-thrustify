import {
  DT,
  Field,
  Kind,
  model,
  grabbedAfter,
  readState,
  type Command,
  type Flight,
  type History,
  type Load,
} from "./engine";

const emptyLoad = { x: 0.5, y: 0, mass: 0 };
const maxStepsPerFrame = 24;

export class FlightSession {
  readonly previous = new Float32Array(Field.End);
  private recording!: History;
  private lastFrame = 0;
  width = 0;
  height = 0;
  elapsed = 0;
  grabbed = false;
  paused = false;
  payload: Load = emptyLoad;

  constructor(
    private readonly wasm: Flight,
    readonly state: Float32Array,
  ) {}

  get tick() {
    return this.recording.until;
  }

  reset(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.wasm.init(width, height);
    this.recording = { v: 1, model, w: width, h: height, until: 0, events: [] };
    this.payload = emptyLoad;
    this.grabbed = false;
    this.lastFrame = this.elapsed = 0;
    this.sync();
  }

  capture(): History {
    return {
      ...this.recording,
      events: this.recording.events.slice(),
      observed: Array.from(this.state),
    };
  }

  apply([kind, x = 0, y = 0, z = 0, w = 0]: Command) {
    this.wasm.event(kind, x, y, z, w);
    this.recording.events.push([this.tick, kind, x, y, z, w]);
    if (kind === Kind.Resize) {
      this.width = x;
      this.height = y;
    }
    if (kind === Kind.Load) this.payload = { x, y, mass: z };
    this.grabbed = grabbedAfter(kind, this.grabbed);
    this.sync();
  }

  resetClock() {
    this.lastFrame = 0;
  }

  stepsDue(time: number) {
    if (this.lastFrame && !this.paused) this.elapsed += Math.max(0, time - this.lastFrame);
    this.lastFrame = time;
    if (this.paused) return 0;
    const steps = Math.min(maxStepsPerFrame, Math.floor(this.elapsed / DT));
    this.elapsed -= steps * DT;
    return steps;
  }

  advance(steps: number) {
    if (steps <= 0) return;
    this.wasm.step(steps - 1);
    this.previous.set(readState(this.wasm));
    this.wasm.step(1);
    this.recording.until += steps;
    this.state.set(readState(this.wasm));
  }

  private sync() {
    this.state.set(readState(this.wasm));
    this.previous.set(this.state);
  }
}
