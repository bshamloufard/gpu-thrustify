import { BUTTON_HEIGHT, BUTTON_WIDTH, toPixels } from "../flight/units";
import { Pose } from "../geometry";
import { palette } from "./palette";
import { pixelRatio, snapToPixel } from "./pixels";

export type Context = CanvasRenderingContext2D;
export type Reveal = (x: number, y: number) => number;

export function drawSquare(ctx: Context, x: number, y: number, size: number) {
  if (size < 0.2) return;
  const ratio = pixelRatio();
  const side = Math.max(1 / ratio, snapToPixel(size, ratio));
  ctx.fillRect(snapToPixel(x - side / 2, ratio), snapToPixel(y - side / 2, ratio), side, side);
}

export function drawHollowSquare(ctx: Context, x: number, y: number, size: number) {
  if (size < 2) {
    ctx.fillStyle = ctx.strokeStyle;
    drawSquare(ctx, x, y, size);
    return;
  }
  const ratio = pixelRatio();
  const side = snapToPixel(size, ratio);
  const left = snapToPixel(x - side / 2, ratio);
  const top = snapToPixel(y - side / 2, ratio);
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, top + 0.5, side - 1, side - 1);
}

export function drawBrackets(ctx: Context, width: number, height: number, arm: number, closed = 0) {
  const armX = arm + closed * (width / 2 - arm);
  const armY = arm + closed * (height / 2 - arm);
  ctx.beginPath();
  for (const right of [-1, 1])
    for (const down of [-1, 1]) {
      const x = right * (width / 2 - 0.5);
      const y = down * (height / 2 - 0.5);
      ctx.moveTo(x - right * armX, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y - down * armY);
    }
  ctx.stroke();
}

export function drawAt(ctx: Context, { x, y, angle, scale }: Pose, draw: () => void) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  draw();
  ctx.restore();
}

export function drawHullOutline(ctx: Context, pose: Pose, color = palette.ink) {
  const { x, y } = toPixels(pose);
  drawAt(ctx, new Pose(x, y, -pose.angle), () => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      0.75 - BUTTON_WIDTH / 2,
      0.75 - BUTTON_HEIGHT / 2,
      BUTTON_WIDTH - 1.5,
      BUTTON_HEIGHT - 1.5,
    );
  });
}
