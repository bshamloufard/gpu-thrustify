import { Pose } from "../geometry";
import { CraftState } from "./state";

export class Tape {
  constructor(readonly values: Float32Array<ArrayBuffer>) {}

  static ofTicks(ticks: number) {
    return new Tape(new Float32Array(CraftState.LENGTH * (ticks + 1)));
  }

  at(tick: number) {
    const start = CraftState.LENGTH * tick;
    return new CraftState(this.values.subarray(start, start + CraftState.LENGTH));
  }

  record(tick: number, state: CraftState) {
    this.values.set(state.values, CraftState.LENGTH * tick);
  }
}

export function poseAt(poses: Float32Array, index: number) {
  const [x, y, angle] = poses.subarray(3 * index);
  return new Pose(x, y, angle);
}
