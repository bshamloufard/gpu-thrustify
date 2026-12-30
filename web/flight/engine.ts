import { asset } from "./assets";

declare const MODEL_ID: string;
export const model = MODEL_ID;
export const HZ = 240;
export const CONTROL_HZ = 60;
export const CONTROL_STEPS = HZ / CONTROL_HZ;
export const DEADLINE = 5 * HZ;
export const DT = 1000 / HZ;
export const PX = 144;

export const enum Weight {
  InitialMemory = 1 + 4968,
  InitialRequests = InitialMemory + 32,
  End = InitialRequests + 8,
}

export function checkWeights(weights: Float32Array) {
  if (
    weights.length !== Weight.End ||
    ![60, 120].includes(weights[0]) ||
    !weights.every(Number.isFinite)
  ) {
    throw new Error("Invalid pilot export");
  }
}

// Layout of the fixed-size buffer from browser::read.
export const enum Field {
  X,
  Y,
  Angle,
  VelocityX,
  VelocityY,
  Spin,
  Powered,
  Held,
  Contact,
  Gravity,
  Broken,
  Tick,
  Ball,
  BallX,
  BallY,
  Boundary,
  Requested = 16,
  Hidden = 24,
  End = 56,
}

// Both hand grips and point loads use local coordinates in button widths.
export function clampToButton(x: number, y: number) {
  return { x: Math.max(-0.5, Math.min(0.5, x)), y: Math.max(-1 / 6, Math.min(1 / 6, y)) };
}

export type Load = { x: number; y: number; mass: number };

export type Command =
  | [Kind.Power | Kind.Gravity | Kind.Release]
  | [Kind.Mask, broken: number]
  | [Kind.Load, x: number, y: number, mass: number]
  | [Kind.Grab, x: number, y: number, gripX: number, gripY: number]
  | [Kind.Resize, width: number, height: number]
  | [Kind.Throw | Kind.Fling, vx: number, vy: number]
  | [Kind.Shot, x: number, y: number, vx: number, vy: number];

export type Send = (command: Command, time?: number) => void;
export type Action = [tick: number, kind: Kind, x: number, y: number, z: number, w: number];
export type History = {
  v: 1;
  model: string;
  w: number;
  h: number;
  until: number;
  observed?: number[];
  events: Action[];
};

// Stable action codes shared with the Wasm bridge and version 1 recordings.
export const enum Kind {
  Power = 0,
  Gravity = 1,
  Mask = 2,
  Load = 3,
  Grab = 4,
  Release = 5,
  Resize = 6,
  LegacyShot = 7,
  Throw = 8,
  Shot = 9,
  Fling = 10,
}

export function grabbedAfter(kind: Kind, grabbed: boolean) {
  if (kind === Kind.Grab) return true;
  if (kind === Kind.Release || kind === Kind.Fling) return false;
  return grabbed;
}

export type Flight = {
  memory: WebAssembly.Memory;
  weights(): number;
  init(w: number, h: number): void;
  event(kind: number, x: number, y: number, z: number, w: number): void;
  aim(x: number, y: number, vx: number, vy: number): number;
  step(n: number): void;
  read(): number;
  packet(): number;
  crowd(n: number): void;
  scatter(i: number): void;
  crowd_step(n: number): number;
  trial(mask: number): number;
  race_start(x: number, y: number, vx: number, vy: number): void;
  compare_step(): void;
  fork(): void;
  replay(): number;
};

export function view(wasm: Flight, offset: number, n: number) {
  return new Float32Array(wasm.memory.buffer, offset, n);
}

// This view aliases the Wasm packet. Copy values that must survive the next read.
export function readState(wasm: Flight) {
  return view(wasm, wasm.read(), Field.End);
}

export async function loadWeights() {
  const response = await fetch(asset("pilot.bin"));
  const bytes = await response.arrayBuffer();
  const weights = new Float32Array(bytes);
  checkWeights(weights);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  if (!hash.startsWith(model)) throw Error("Model version mismatch");
  return weights;
}

export async function load() {
  const [{ instance }, weights] = await Promise.all([
    WebAssembly.instantiateStreaming(fetch(asset("flight.wasm"))),
    loadWeights(),
  ]);
  const wasm = instance.exports as unknown as Flight;
  view(wasm, wasm.weights(), Weight.End).set(weights);
  return { wasm, weights };
}
