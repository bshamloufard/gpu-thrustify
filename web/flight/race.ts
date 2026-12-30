import { asset } from "./assets";
import { CONTROL_STEPS, DEADLINE, Field, type Flight, load, readState } from "./engine";

type TinyPilot = (pose: number[], prior: number[]) => number[];
export type Throw = { x: number; y: number; power: number };
export type Track = { poses: Float32Array; finish: number };
export type Race = { full: Track; tiny: Track };

export function pull(x: number, y: number): Throw {
  return { x, y, power: Math.min(1, Math.hypot(x, y) / 1.4) };
}

function stepTiny(wasm: Flight, state: Float32Array, pilot: TinyPilot) {
  const [x, y, angle, vx, vy, spin] = state;
  const prior = state.subarray(Field.Requested, Field.Hidden);
  const command =
    state[Field.Tick] % CONTROL_STEPS === 0
      ? pilot([x, y, vx, vy, angle, spin], Array.from(prior))
      : prior;
  state.set(command);
  wasm.compare_step();
}

function fly(wasm: Flight, tiny?: TinyPilot): Track {
  wasm.fork();
  const state = readState(wasm);
  const poses = new Float32Array(3 * (DEADLINE + 1));
  const pose = state.subarray(Field.X, Field.Angle + 1);
  poses.set(pose);
  for (let tick = 1; tick <= DEADLINE; tick++) {
    if (tiny) stepTiny(wasm, state, tiny);
    else wasm.step(1);
    wasm.read();
    poses.set(pose, 3 * tick);
    if (state[Field.Held]) return { poses, finish: tick };
  }
  return { poses, finish: 0 };
}

export async function loadRace(width: number, height: number) {
  const [{ wasm }, tiny] = await Promise.all([load(), import(asset("tiny.js"))]);
  wasm.init(width, height);
  return ({ x, y, power }: Throw): Race => {
    const scale = (-6 * power) / (Math.hypot(x, y) || 1);
    wasm.race_start(x, y, x * scale, y * scale);
    return { full: fly(wasm), tiny: fly(wasm, tiny.default()) };
  };
}
