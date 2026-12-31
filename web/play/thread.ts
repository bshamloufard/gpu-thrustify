import { smooth } from "../animation";
import { type Context, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import type { Point } from "../geometry";

const RETURN_SECONDS = 0.22;

export function threadLeft(age: number) {
  return 1 - smooth(age / RETURN_SECONDS);
}

export function drawThread(ctx: Context, tie: Point, reach: Point, age = 0) {
  const left = threadLeft(age);
  const x = left * reach.x;
  const y = left * reach.y;
  if (!x && !y) return { x, y };
  const ring = 0.08 * Math.sin((22 * age) / RETURN_SECONDS);
  ctx.strokeStyle = ctx.fillStyle = palette.you;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tie.x, tie.y);
  ctx.quadraticCurveTo(tie.x + x / 2 - ring * y, tie.y + y / 2 + ring * x, tie.x + x, tie.y + y);
  ctx.stroke();
  drawSquare(ctx, tie.x + x, tie.y + y, 9 * Math.min(1, 3 * left));
  return { x, y };
}
