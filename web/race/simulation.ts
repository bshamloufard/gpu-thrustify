import { encode, Kind } from "../flight/actions";
import { assetUrl } from "../flight/assets";
import { Engine } from "../flight/engine";
import type { Run } from "../flight/playback";
import type { CraftState } from "../flight/state";
import { Tape } from "../flight/tape";
import {
  DEADLINE_TICKS,
  MAX_THROW_SPEED,
  TICKS_PER_DECISION,
  TICKS_PER_SECOND,
} from "../flight/units";
import type { Point, Size } from "../geometry";

const FULL_SPEED_DISTANCE = 1.4;

type SmallPilot = (pose: number[], lastCommand: number[]) => ArrayLike<number>;

export class RaceSimulation {
  static async load() {
    const [engine, small] = await Promise.all([Engine.load(), import(assetUrl("tiny.js"))]);
    return new RaceSimulation(engine, small.default);
  }

  private constructor(
    private readonly engine: Engine,
    private readonly createSmallPilot: () => SmallPilot,
  ) {}

  run(from: Point, size: Size) {
    const distance = Math.hypot(from.x, from.y);
    const power = Math.min(1, distance / FULL_SPEED_DISTANCE);
    const scale = (-MAX_THROW_SPEED * power) / (distance || 1);
    this.engine.start(size);
    this.engine.startRace(from, { x: from.x * scale, y: from.y * scale });
    return [this.fly(), this.fly(this.createSmallPilot())];
  }

  private fly(pilot?: SmallPilot): Run {
    const { engine } = this;
    engine.returnToRelease();
    let state = engine.read();
    let finishTick: number | undefined;
    let lastTick = DEADLINE_TICKS + TICKS_PER_SECOND;
    const tape = Tape.ofTicks(lastTick);
    tape.record(0, state);
    for (let tick = 1; tick <= lastTick; tick++) {
      const missed = tick > DEADLINE_TICKS && !finishTick;
      if (missed && tick === DEADLINE_TICKS + 1) engine.apply(encode({ kind: Kind.TogglePower }));
      if (pilot && !missed) engine.stepWith(decide(pilot, state));
      else engine.step(1);
      state = engine.read();
      tape.record(tick, state);
      if (finishTick || missed || !state.settled) continue;
      finishTick = tick;
      lastTick = tick + TICKS_PER_SECOND / 2;
    }
    return { tape, finishTick, lastTick };
  }
}

function decide(pilot: SmallPilot, state: CraftState) {
  if (state.tick % TICKS_PER_DECISION) return state.command;
  const { x, y, velocity, angle, spin, command } = state;
  return pilot([x, y, velocity.x, velocity.y, angle, spin], Array.from(command));
}
