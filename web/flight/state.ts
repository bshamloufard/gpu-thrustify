import { type Point, Pose, type Size } from "../geometry";
import type { Load } from "./actions";
import { BUTTON_WIDTH } from "./units";

/** The layout that src/browser.rs writes. */
const enum Field {
  X,
  Y,
  Angle,
  VelocityX,
  VelocityY,
  Spin,
  Powered,
  Settled,
  Touching,
  Gravity,
  BrokenJets,
  Tick,
  BallInFlight,
  BallX,
  BallY,
  Command = 16,
  Memory = 24,
  Length = 56,
}

export class CraftState {
  static readonly LENGTH = Field.Length;

  constructor(readonly values = new Float32Array(Field.Length)) {}

  static waiting({ x, y }: Point) {
    const state = new CraftState();
    state.values[Field.X] = x;
    state.values[Field.Y] = y;
    state.values[Field.Powered] = 1;
    state.values[Field.Gravity] = -5;
    return state;
  }

  get x() {
    return this.values[Field.X];
  }
  get y() {
    return this.values[Field.Y];
  }
  get angle() {
    return this.values[Field.Angle];
  }
  get pose() {
    return new Pose(this.x, this.y, this.angle);
  }
  get velocity(): Point {
    return { x: this.values[Field.VelocityX], y: this.values[Field.VelocityY] };
  }
  get spin() {
    return this.values[Field.Spin];
  }
  get powered() {
    return this.values[Field.Powered] === 1;
  }
  get settled() {
    return this.values[Field.Settled] === 1;
  }
  get touching() {
    return this.values[Field.Touching] === 1;
  }
  get gravity() {
    return this.values[Field.Gravity];
  }
  get brokenJets() {
    return this.values[Field.BrokenJets];
  }
  get tick() {
    return this.values[Field.Tick];
  }
  get ball(): Point | undefined {
    if (!this.values[Field.BallInFlight]) return;
    return { x: this.values[Field.BallX], y: this.values[Field.BallY] };
  }
  get command() {
    return this.values.subarray(Field.Command, Field.Memory);
  }
  get memory() {
    return this.values.subarray(Field.Memory, Field.Length);
  }
  get distancePx() {
    return BUTTON_WIDTH * this.distance;
  }

  isBroken(jet: number) {
    return (this.brokenJets & (1 << jet)) !== 0;
  }

  unrest(distance = this.distance) {
    const { x, y } = this.velocity;
    return 3 * distance + Math.hypot(x, y) + Math.abs(this.spin);
  }

  set(other: CraftState) {
    this.values.set(other.values);
  }

  cutPower() {
    this.values[Field.Powered] = 0;
  }

  private get distance() {
    return Math.hypot(this.x, this.y);
  }
}

export type Flight = {
  state: CraftState;
  previous: CraftState;
  load: Load;
  size: Size;
};
