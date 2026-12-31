import { smooth } from "../animation";
import { clamp, type Size } from "../geometry";
import { noLoad } from "./actions";
import { CraftState, type Flight } from "./state";
import type { Tape } from "./tape";
import { HOLD_TICKS } from "./units";

export type Run = {
  tape: Tape;
  finishTick?: number;
  lastTick: number;
};

export class Playback implements Flight {
  state = new CraftState();
  load = noLoad;
  size: Size = { width: 0, height: 0 };
  run?: Run;

  get previous() {
    return this.state;
  }

  seek(tick: number) {
    if (this.run) this.state = this.run.tape.at(clamp(tick, 0, this.run.lastTick));
  }

  holdProgressAt(tick: number) {
    const finishTick = this.run?.finishTick;
    return finishTick === undefined ? 0 : smooth(1 - (finishTick - tick) / HOLD_TICKS);
  }
}
