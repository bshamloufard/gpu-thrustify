import type { Point, Size } from "../geometry";

/** Codes shared with src/live/action.rs and with version 1 recordings. */
export const enum Kind {
  TogglePower = 0,
  ReverseGravity = 1,
  BreakJets = 2,
  Load = 3,
  Grab = 4,
  Release = 5,
  Resize = 6,
  LegacyShot = 7,
  Throw = 8,
  Shot = 9,
  Fling = 10,
}

export type Load = Point & { mass: number };
export const noLoad: Load = { x: 0, y: 0, mass: 0 };
export const TAP_MASS = 0.1;
export const MAX_LOAD_MASS = 0.4;

export type Action =
  | { kind: Kind.TogglePower | Kind.ReverseGravity | Kind.Release }
  | { kind: Kind.BreakJets; brokenJets: number }
  | { kind: Kind.Load; load: Load }
  | { kind: Kind.Grab; hand: Point; grip: Point }
  | { kind: Kind.Resize; size: Size }
  | { kind: Kind.Throw | Kind.Fling; velocity: Point }
  | { kind: Kind.Shot; from: Point; velocity: Point };

export type Send = (action: Action, time?: number) => void;

export type EncodedAction = [kind: Kind, x: number, y: number, z: number, w: number];

export function encode(action: Action): EncodedAction {
  const { kind } = action;
  switch (kind) {
    case Kind.BreakJets:
      return [kind, action.brokenJets, 0, 0, 0];
    case Kind.Load:
      return [kind, action.load.x, action.load.y, action.load.mass, 0];
    case Kind.Grab:
      return [kind, action.hand.x, action.hand.y, action.grip.x, action.grip.y];
    case Kind.Resize:
      return [kind, action.size.width, action.size.height, 0, 0];
    case Kind.Throw:
    case Kind.Fling:
      return [kind, action.velocity.x, action.velocity.y, 0, 0];
    case Kind.Shot:
      return [kind, action.from.x, action.from.y, action.velocity.x, action.velocity.y];
    default:
      return [kind, 0, 0, 0, 0];
  }
}
