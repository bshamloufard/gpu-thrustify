import { Field, PX, Weight } from "../flight/engine";

/** Geometric pose in button widths, viewport in CSS px, positive y up. */
export interface GPUWorld {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  width: number;
  height: number;
  gravity?: number;
  broken?: number;
  tick?: number; // policy phase at release, shared by all copies
  mass?: number; // added point mass
  loadX?: number;
  loadY?: number;
  prior?: Float32Array;
  hidden?: Float32Array;
}

/** Copy the shared release conditions before the Wasm packet is reused. */
export function releaseState(state: Float32Array) {
  return {
    gravity: state[Field.Gravity],
    broken: state[Field.Broken],
    tick: state[Field.Tick],
    prior: state.slice(Field.Requested, Field.Hidden),
    hidden: state.slice(Field.Hidden, Field.End),
  };
}

// Offsets are in 32-bit words. Keep both storage buffers aligned to their WGSL structs.
export const enum BodyWord {
  Broken = 11,
  Tick = 14,
  Settled = 17,
  PreviousPose = 18,
  Size = 22,
}
export const enum PilotWord {
  Prior = 7,
  Hidden = 15,
  Size = 47,
}
export const COMMANDS = PilotWord.Hidden - PilotWord.Prior;
export const GRID_SIDE = 16;
export const MASK_COUNT = GRID_SIDE ** 2;

/** Consecutive columns and rows differ by one failed jet. */
export function tileMask(index: number) {
  const gray = (n: number) => n ^ (n >> 1);
  return gray(index % GRID_SIDE) | (gray(Math.floor(index / GRID_SIDE)) << 4);
}

function packBody(bodies: Float32Array, bits: Uint32Array, base: number, body: GPUWorld) {
  const { x, y, vx, vy, angle, spin, mass: extra = 0, loadX = 0, loadY = 0 } = body;
  const mass = 1 + extra;
  const qx = (loadX * extra) / mass;
  const qy = (loadY * extra) / mass;
  const ox = Math.cos(angle) * qx - Math.sin(angle) * qy;
  const oy = Math.sin(angle) * qx + Math.cos(angle) * qy;
  const inertia = 5 / 54 + extra * (loadX * loadX + loadY * loadY) - mass * (qx * qx + qy * qy);
  bodies.set(
    [
      x + ox,
      y + oy,
      vx - spin * oy,
      vy + spin * ox,
      angle,
      spin,
      qx,
      qy,
      mass,
      inertia,
      body.gravity ?? -5,
      0,
      body.width / (2 * PX),
      body.height / (2 * PX),
    ],
    base,
  );
  bits[base + BodyWord.Broken] = body.broken ?? 0;
  bodies.set([x, y, angle], base + BodyWord.PreviousPose);
}

export function pack(worlds: GPUWorld[], weights: Float32Array) {
  const bodies = new Float32Array(worlds.length * BodyWord.Size);
  const bits = new Uint32Array(bodies.buffer);
  const pilots = new Float32Array(worlds.length * PilotWord.Size);
  const hidden = weights.subarray(Weight.InitialMemory, Weight.InitialRequests);
  const prior = weights.subarray(Weight.InitialRequests);
  worlds.forEach((body, i) => {
    packBody(bodies, bits, i * BodyWord.Size, body);
    pilots.set(body.prior ?? prior, i * PilotWord.Size + PilotWord.Prior);
    pilots.set(body.hidden ?? hidden, i * PilotWord.Size + PilotWord.Hidden);
  });
  return { bodies, pilots };
}

/** The staging buffer contains one body followed by its eight requests. */
export function readPose(data: ArrayBuffer) {
  const bits = new Uint32Array(data);
  const pose = new Float32Array(data);
  const [cx, cy, , , angle, , qx, qy] = pose;
  const thrust = pose.subarray(BodyWord.Size);
  for (let i = 0; i < COMMANDS; i++) {
    if (bits[BodyWord.Broken] & (1 << i)) thrust[i] = 0;
  }
  return {
    tick: bits[BodyWord.Tick],
    angle,
    thrust,
    x: cx - Math.cos(angle) * qx + Math.sin(angle) * qy,
    y: cy - Math.sin(angle) * qx - Math.cos(angle) * qy,
  };
}
