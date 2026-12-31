import { smooth } from "../animation";
import { type Context, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import type { ShotPath } from "../flight/engine";
import { BUTTON_WIDTH, fromPixels, toPixels } from "../flight/units";
import { clamp, distanceBetween, type Point, type Size } from "../geometry";

const BALL_RADIUS = 9;
export const MAX_SHOT_SPEED = 12;

export type Shot = {
  from: Point;
  velocity: Point;
  pullPx?: Point;
};

export function pullShot(from: Point, hand: Point, slop: number, stage: Size): Shot {
  const { x, y } = toPixels({ x: hand.x - from.x, y: hand.y - from.y });
  const distance = Math.hypot(x, y);
  if (distance <= slop) return { from, velocity: { x: 0, y: 0 } };
  const longest = clamp(Math.round(Math.min(stage.width, stage.height) / 4), 80, 120);
  const share = Math.min(distance, longest) / distance;
  const speed = (MAX_SHOT_SPEED * share) / longest;
  return {
    from,
    velocity: { x: -x * speed, y: y * speed },
    pullPx: { x: x * share, y: y * share },
  };
}

export function shotAt(target: Point, stage: Size): Shot {
  const from = fromPixels({ x: -0.32 * stage.width, y: 0.32 * stage.height });
  const x = target.x - from.x;
  const y = target.y - from.y;
  const speed = MAX_SHOT_SPEED / Math.max(0.1, Math.hypot(x, y));
  return { from, velocity: { x: x * speed, y: y * speed } };
}

export function drawBall(ctx: Context, center: Point, size = 1) {
  circle(ctx, center, BALL_RADIUS * size);
  ctx.fillStyle = palette.you;
  ctx.fill();
}

export function drawPath(ctx: Context, path: ShotPath, speed: number, age: number) {
  const { points, hits } = path;
  const last = points.length - 1;
  const end = points[last];
  const stride = Math.max(4, Math.ceil(14 / speed));
  const shown = last * smooth(age / 0.25);
  ctx.fillStyle = palette.you;
  for (let tick = stride; tick < shown; tick += stride) {
    const pxFromStart = distanceBetween(points[tick], points[0]) * BUTTON_WIDTH;
    const pxFromEnd = distanceBetween(points[tick], end) * BUTTON_WIDTH;
    if (pxFromStart < 14 || (hits && pxFromEnd < BALL_RADIUS + 3)) continue;
    const { x, y } = toPixels(points[tick]);
    drawSquare(ctx, x, y, 4 - (hits ? 1.5 : 3) * (tick / last));
  }
  if (!hits || shown < last) return;
  circle(ctx, end, BALL_RADIUS - 0.5);
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.you;
  ctx.stroke();
}

function circle(ctx: Context, center: Point, radius: number) {
  const { x, y } = toPixels(center);
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, radius), 0, 2 * Math.PI);
}
