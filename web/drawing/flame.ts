import type { Point } from "../geometry";
import { type Context, drawHollowSquare, drawSquare } from "./marks";
import { palette } from "./palette";

export type Exit = Point & { dx: number; dy: number };

type Flame = {
  thrust: number;
  reach: number;
  pitch: number;
  seconds: number;
  hollow: boolean;
};

export function drawFlame(
  ctx: Context,
  { x, y, dx, dy }: Exit,
  { thrust, reach, pitch, seconds, hollow }: Flame,
) {
  const length = reach * (0.16 + 0.84 * thrust) * (1 + 0.07 * Math.sin(seconds * 61 + x));
  const side = reach * (0.09 + 0.09 * thrust);
  const span = Math.ceil(reach / pitch);
  const middleColumn = Math.floor((x + (dx * reach) / 2) / pitch);
  const middleRow = Math.floor((y + (dy * reach) / 2) / pitch);

  function heatAt(cellX: number, cellY: number) {
    const along = ((cellX - x) * dx + (cellY - y) * dy) / length;
    if (along < -0.02 || along > 1) return 0;
    const across = (cellY - y) * dx - (cellX - x) * dy;
    const width = side * (0.7 + thrust * Math.sin(Math.PI * Math.min(1, along * 1.5)));
    const shocks = 1 + 0.4 * thrust * Math.cos((along * length) / (0.075 * reach));
    return Math.exp(-((across / width) ** 2)) * (1 - along) * (0.5 + 2 * thrust) * shocks;
  }

  ctx.strokeStyle = palette.heat;
  for (let column = middleColumn - span; column <= middleColumn + span; column++)
    for (let row = middleRow - span; row <= middleRow + span; row++) {
      const cellX = (column + 0.5) * pitch;
      const cellY = (row + 0.5) * pitch;
      const heat = heatAt(cellX, cellY);
      const size = pitch * Math.sqrt(1 - Math.exp(-1.7 * heat));
      if (size < pitch * 0.18) continue;
      if (hollow) {
        drawHollowSquare(ctx, cellX, cellY, Math.min(size, pitch - 1));
      } else {
        ctx.fillStyle = flameColor(heat);
        drawSquare(ctx, cellX, cellY, size);
      }
    }
}

function flameColor(heat: number) {
  if (heat > 1.35) return palette.light;
  return heat > 0.62 ? palette.hot : palette.heat;
}
