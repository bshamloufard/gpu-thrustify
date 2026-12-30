import {
  Field,
  Kind,
  HZ,
  model,
  grabbedAfter,
  readState,
  type Action,
  type History,
  type Flight,
} from "./engine";

export const MAX_REPLAY_SIZE = 4_000_000;
const validSize = (pixels: number) => Number.isFinite(pixels) && pixels >= 160 && pixels <= 16384;
const onButton = (x: number, y: number) => Math.abs(x) <= 0.5 && Math.abs(y) <= Math.fround(1 / 6);

function inRange([, kind, x, y, z, w]: Action, grabbed: boolean) {
  switch (kind) {
    case Kind.Mask:
      return Number.isInteger(x) && x >= 0 && x <= 255;
    case Kind.Resize:
      return validSize(x) && validSize(y);
    case Kind.Grab:
      return onButton(z, w) && Math.hypot(x, y) <= 160;
    case Kind.Load:
      return onButton(x, y) && z >= 0 && z <= 0.4;
    case Kind.Fling:
      return grabbed && !z && !w && Math.hypot(x, y) <= 6.00001;
    case Kind.Throw:
      return Math.hypot(x, y) <= 6.00001;
    case Kind.LegacyShot:
    case Kind.Shot:
      return Math.hypot(x, y) <= 160 && Math.hypot(z, w) <= 1000;
    case Kind.Power:
    case Kind.Gravity:
    case Kind.Release:
      return true;
  }
}

export function parse(text: string): History {
  if (text.length > MAX_REPLAY_SIZE) throw Error("Replay is too large");
  const data: History = JSON.parse(text);
  if (
    data?.v !== 1 ||
    data.model !== model ||
    !validSize(data.w) ||
    !validSize(data.h) ||
    !Array.isArray(data.events) ||
    data.events.length > 30_000 ||
    !Number.isInteger(data.until) ||
    data.until < 0 ||
    data.until > 30 * 60 * HZ
  )
    throw Error("Unsupported replay or model");

  const { observed } = data;
  if (
    observed !== undefined &&
    (!Array.isArray(observed) || observed.length !== Field.End || !observed.every(Number.isFinite))
  )
    throw Error("Invalid recorded state");

  let previous = 0;
  let grabbed = false;
  for (const action of data.events) {
    if (!Array.isArray(action) || action.length !== 6 || !action.every(Number.isFinite))
      throw Error("Invalid action");
    const [tick, kind] = action;
    if (!Number.isInteger(tick) || tick < previous || tick > data.until)
      throw Error("Invalid event time");
    if (!inRange(action, grabbed)) throw Error("Action out of range");
    grabbed = grabbedAfter(kind, grabbed);
    previous = tick;
  }
  return data;
}

export function restore(wasm: Flight, history: History) {
  let { w: width, h: height } = history;
  let payload = { loadX: 0, loadY: 0, mass: 0 };
  let tick = 0;
  wasm.init(width, height);
  for (const [at, kind, x, y, z, w] of history.events) {
    wasm.step(at - tick);
    wasm.event(kind, x, y, z, w);
    if (kind === Kind.Resize) {
      width = x;
      height = y;
    }
    if (kind === Kind.Load) payload = { loadX: x, loadY: y, mass: z };
    tick = at;
  }
  wasm.step(history.until - tick);
  const state = readState(wasm);
  if (history.observed?.some((value, i) => value !== state[i]))
    throw Error("Replay differs from the recorded flight. No result awarded.");
  return { width, height, ...payload, mask: state[Field.Broken] };
}
