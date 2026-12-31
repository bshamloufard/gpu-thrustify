import type { Size } from "../geometry";
import { type EncodedAction, Kind, MAX_LOAD_MASS, noLoad } from "./actions";
import type { Engine } from "./engine";
import { CraftState } from "./state";
import { MAX_THROW_SPEED, MIN_WINDOW_SIDE, TICKS_PER_SECOND } from "./units";
import { MODEL } from "./weights";

export const MAX_CHARACTERS = 4_000_000;
const MAX_ACTIONS = 30_000;
const MAX_TICKS = 30 * 60 * TICKS_PER_SECOND;

export type RecordedAction = [tick: number, ...action: EncodedAction];

type RecordingFile = {
  v: 1;
  model: string;
  w: number;
  h: number;
  until: number;
  events: RecordedAction[];
  observed?: number[];
};

export class Recording {
  constructor(
    readonly size: Size,
    private readonly ticks: number,
    private readonly actions: RecordedAction[],
    readonly observed?: number[],
  ) {}

  static parse(text: string) {
    if (text.length > MAX_CHARACTERS) throw new Error("Replay is too large");
    const file: RecordingFile = JSON.parse(text);
    checkHeader(file);
    checkObserved(file.observed);
    checkActions(file);
    return new Recording({ width: file.w, height: file.h }, file.until, file.events, file.observed);
  }

  toJSON(): RecordingFile {
    const { size, ticks, actions, observed } = this;
    const { width: w, height: h } = size;
    return { v: 1, model: MODEL, w, h, until: ticks, events: actions, observed };
  }

  replay(engine: Engine) {
    let { size } = this;
    let load = noLoad;
    let tick = 0;
    engine.start(size);
    for (const [at, ...action] of this.actions) {
      const [kind, x, y, z] = action;
      engine.step(at - tick);
      engine.apply(action);
      if (kind === Kind.Resize) size = { width: x, height: y };
      if (kind === Kind.Load) load = { x, y, mass: z };
      tick = at;
    }
    engine.step(this.ticks - tick);
    const { values, brokenJets } = engine.read();
    if (this.observed?.some((value, i) => value !== values[i]))
      throw new Error("Replay differs from the recorded flight. No result awarded.");
    return { size, load, brokenJets };
  }
}

function checkHeader(file: RecordingFile) {
  const supported =
    file?.v === 1 &&
    file.model === MODEL &&
    isWindowSide(file.w) &&
    isWindowSide(file.h) &&
    Array.isArray(file.events) &&
    file.events.length <= MAX_ACTIONS &&
    Number.isInteger(file.until) &&
    file.until >= 0 &&
    file.until <= MAX_TICKS;
  if (!supported) throw new Error("Unsupported replay or model");
}

function checkObserved(observed: RecordingFile["observed"]) {
  if (observed !== undefined && !isNumbers(observed, CraftState.LENGTH))
    throw new Error("Invalid recorded state");
}

function checkActions({ events, until }: RecordingFile) {
  let previous = 0;
  let held = false;
  for (const recorded of events) {
    if (!isNumbers(recorded, 6)) throw new Error("Invalid action");
    const [tick, ...action] = recorded;
    if (!Number.isInteger(tick) || tick < previous || tick > until)
      throw new Error("Invalid event time");
    if (!isInRange(action, held)) throw new Error("Action out of range");
    const [kind] = action;
    if (kind === Kind.Grab) held = true;
    if (kind === Kind.Release || kind === Kind.Fling) held = false;
    previous = tick;
  }
}

function isInRange([kind, x, y, z, w]: EncodedAction, held: boolean) {
  switch (kind) {
    case Kind.BreakJets:
      return Number.isInteger(x) && x >= 0 && x <= 255;
    case Kind.Resize:
      return isWindowSide(x) && isWindowSide(y);
    case Kind.Grab:
      return isOnButton(z, w) && Math.hypot(x, y) <= 160;
    case Kind.Load:
      return isOnButton(x, y) && z >= 0 && z <= MAX_LOAD_MASS;
    case Kind.Fling:
      return held && !z && !w && Math.hypot(x, y) <= MAX_THROW_SPEED + 1e-5;
    case Kind.Throw:
      return Math.hypot(x, y) <= MAX_THROW_SPEED + 1e-5;
    case Kind.LegacyShot:
    case Kind.Shot:
      return Math.hypot(x, y) <= 160 && Math.hypot(z, w) <= 1000;
    case Kind.TogglePower:
    case Kind.ReverseGravity:
    case Kind.Release:
      return true;
  }
}

function isNumbers(values: unknown, length: number) {
  return Array.isArray(values) && values.length === length && values.every(Number.isFinite);
}

function isWindowSide(px: number) {
  return Number.isFinite(px) && px >= MIN_WINDOW_SIDE && px <= 16384;
}

function isOnButton(x: number, y: number) {
  return Math.abs(x) <= 0.5 && Math.abs(y) <= Math.fround(1 / 6);
}
