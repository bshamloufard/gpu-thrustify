import type { Size } from "../geometry";
import { type Action, encode, Kind, noLoad } from "./actions";
import type { Engine } from "./engine";
import { type RecordedAction, Recording } from "./recording";
import { CraftState, type Flight } from "./state";
import { TICK_MS } from "./units";

const MAX_TICKS_PER_FRAME = 24;

export class LiveFlight implements Flight {
  readonly previous = new CraftState();
  size: Size = { width: 0, height: 0 };
  load = noLoad;
  unsimulatedMs = 0;
  private startSize = this.size;
  private actions: RecordedAction[] = [];
  private lastFrame = 0;

  constructor(
    private readonly engine: Engine,
    readonly state: CraftState,
  ) {}

  start(size: Size) {
    this.size = this.startSize = size;
    this.load = noLoad;
    this.actions = [];
    this.lastFrame = this.unsimulatedMs = 0;
    this.engine.start(size);
    this.readState();
  }

  record() {
    const { startSize, state, actions } = this;
    return new Recording(startSize, state.tick, actions.slice(), Array.from(state.values));
  }

  apply(action: Action) {
    const encoded = encode(action);
    this.engine.apply(encoded);
    this.actions.push([this.state.tick, ...encoded]);
    if (action.kind === Kind.Resize) this.size = action.size;
    if (action.kind === Kind.Load) this.load = action.load;
    this.readState();
  }

  resetClock() {
    this.lastFrame = 0;
  }

  takeDueTicks(time: number, paused: boolean) {
    if (this.lastFrame && !paused) this.unsimulatedMs += Math.max(0, time - this.lastFrame);
    this.lastFrame = time;
    if (paused) return 0;
    const ticks = Math.min(MAX_TICKS_PER_FRAME, Math.floor(this.unsimulatedMs / TICK_MS));
    this.unsimulatedMs -= ticks * TICK_MS;
    return ticks;
  }

  advance(ticks: number) {
    if (!ticks) return;
    this.engine.step(ticks - 1);
    this.previous.set(this.engine.read());
    this.engine.step(1);
    this.state.set(this.engine.read());
  }

  private readState() {
    this.state.set(this.engine.read());
    this.previous.set(this.state);
  }
}
