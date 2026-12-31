import { clamp, type Point } from "../geometry";

export const TICKS_PER_SECOND = 240;
export const TICKS_PER_DECISION = 4;
export const TICK_MS = 1000 / TICKS_PER_SECOND;
export const DEADLINE_TICKS = 5 * TICKS_PER_SECOND;
export const HOLD_TICKS = TICKS_PER_SECOND;

export const BUTTON_WIDTH = 144;
export const BUTTON_HEIGHT = BUTTON_WIDTH / 3;
export const BUTTON_INERTIA = 5 / 54;
export const MIN_WINDOW_SIDE = 160;
export const MAX_THROW_SPEED = 6;

/** The physics measures in button widths with y up, the page in px with y down. */
export function toPixels({ x, y }: Point): Point {
  return { x: x * BUTTON_WIDTH, y: -y * BUTTON_WIDTH };
}

export function fromPixels({ x, y }: Point): Point {
  return { x: x / BUTTON_WIDTH, y: -y / BUTTON_WIDTH };
}

export function clampToButton({ x, y }: Point): Point {
  return { x: clamp(x, -1 / 2, 1 / 2), y: clamp(y, -1 / 6, 1 / 6) };
}
