import { reducedMotion, smooth } from "../animation";
import { type Context, drawHollowSquare, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { pixelRatio, snapToPixel } from "../drawing/pixels";
import { clamp, distanceBetween, type Point, type Size, unit } from "../geometry";

const PITCH = 12;
const FULL_SHIFT = 14;
const FULL_PULL = 120;
const TRAIL_SECONDS = 0.08;
const BURST_SECONDS = 0.31;

type Pull = { start: Point; pull: Point };
type Burst = { point: Point; direction: Point; power: number; age: number };

class Shifts {
  readonly x: Float32Array;
  readonly y: Float32Array;

  constructor(tiles: number) {
    this.x = new Float32Array(tiles);
    this.y = new Float32Array(tiles);
  }

  push(tile: number, direction: Point, px: number) {
    if (px <= Math.hypot(this.x[tile], this.y[tile])) return;
    this.x[tile] = px * direction.x;
    this.y[tile] = px * direction.y;
  }

  scale(factor: number) {
    for (let tile = 0; tile < this.x.length; tile++) {
      this.x[tile] *= factor;
      this.y[tile] *= factor;
    }
  }

  copy({ x, y }: Shifts) {
    this.x.set(x);
    this.y.set(y);
  }
}

export class PageTiles {
  private columns = 0;
  private rows = 0;
  private shifts = new Shifts(0);
  private trail = new Shifts(0);
  private trailStrength = 0;
  private pulls: Pull[] = [];
  private bursts: Burst[] = [];
  private empty = true;

  clear() {
    this.trail.scale(0);
    this.trailStrength = 0;
    this.bursts = [];
  }

  pull(start: Point, pull: Point) {
    if (!reducedMotion.matches && (pull.x || pull.y)) this.pulls.push({ start, pull });
  }

  burst(point: Point, direction: Point, power: number) {
    if (!reducedMotion.matches)
      this.bursts.push({ point, direction: unit(direction), power, age: 0 });
  }

  drag(from: Point, to: Point) {
    const length = distanceBetween(from, to);
    if (!length || reducedMotion.matches) return;
    const direction = unit({ x: to.x - from.x, y: to.y - from.y });
    for (let done = -PITCH; done < length - PITCH; done += PITCH / 2) {
      const point = { x: from.x + direction.x * done, y: from.y + direction.y * done };
      this.forEachNear(point, 2 * PITCH, (tile, dx, dy) => {
        const px = FULL_SHIFT * Math.exp(-(dx * dx + dy * dy) / 130);
        this.trail.push(tile, direction, px);
      });
    }
    this.trailStrength = 1;
  }

  draw(ctx: Context, seconds: number, stage: Size) {
    this.fit(ctx.canvas);
    const pulls = this.pulls.splice(0);
    const wasEmpty = this.empty;
    this.empty = !pulls.length && !this.bursts.length && !this.trailStrength;
    if (this.empty && wasEmpty) return;
    this.move(pulls, seconds);
    const ratio = pixelRatio();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (this.empty) return;
    ctx.translate(snapToPixel(stage.width / 2), snapToPixel(stage.height / 2));
    const hands = pulls.map(({ start, pull }) => ({ x: start.x + pull.x, y: start.y + pull.y }));
    this.drawTiles(ctx, hands);
  }

  private fit(canvas: HTMLCanvasElement) {
    const ratio = pixelRatio();
    const columns = 2 * Math.ceil(canvas.width / ratio / 2 / PITCH) + 2;
    const rows = 2 * Math.ceil(canvas.height / ratio / 2 / PITCH) + 2;
    if (columns === this.columns && rows === this.rows) return;
    this.columns = columns;
    this.rows = rows;
    this.shifts = new Shifts(columns * rows);
    this.trail = new Shifts(columns * rows);
  }

  private move(pulls: Pull[], seconds: number) {
    const fade = Math.exp(-seconds / TRAIL_SECONDS);
    this.trailStrength *= fade;
    if (this.trailStrength < 0.04) this.trailStrength = 0;
    this.trail.scale(this.trailStrength ? fade : 0);
    this.shifts.copy(this.trail);
    for (const { start, pull } of pulls)
      this.pushAlong(start, unit(pull), Math.min(1, Math.hypot(pull.x, pull.y) / FULL_PULL), 0.2);
    for (const burst of this.bursts) {
      burst.age += seconds;
      const { point, direction, power, age } = burst;
      const strength = power * Math.min(1, age / 0.05) * (1 - smooth(age / 0.26 - 0.2));
      this.pushAlong(point, direction, strength, 0.4);
    }
    this.bursts = this.bursts.filter(({ age }) => age < BURST_SECONDS);
  }

  private pushAlong(start: Point, direction: Point, strength: number, spread: number) {
    const reach = 190 * strength;
    this.forEachNear(start, reach, (tile, dx, dy) => {
      const distance = Math.hypot(dx, dy);
      const along = dx * direction.x + dy * direction.y;
      if (distance >= reach || along < -PITCH) return;
      const across = dx * direction.y - dy * direction.x;
      const width = PITCH + spread * Math.max(0, along);
      const share = clamp(along / PITCH + 0.8) * Math.exp(-((across / width) ** 2));
      const px = (7 + 15 * strength) * share * (1 - distance / reach);
      this.shifts.push(tile, direction, px);
    });
  }

  private forEachNear(
    { x, y }: Point,
    reach: number,
    visit: (tile: number, dx: number, dy: number) => void,
  ) {
    const { columns, rows } = this;
    const column = x / PITCH + columns / 2 - 0.5;
    const row = y / PITCH + rows / 2 - 0.5;
    const span = reach / PITCH;
    const right = Math.min(columns - 2, column + span);
    const bottom = Math.min(rows - 2, row + span);
    for (let j = Math.max(1, Math.ceil(row - span)); j <= bottom; j++)
      for (let i = Math.max(1, Math.ceil(column - span)); i <= right; i++)
        visit(j * columns + i, (i - column) * PITCH, (j - row) * PITCH);
  }

  private drawTiles(ctx: Context, hands: Point[]) {
    const { columns, rows } = this;
    const { x, y } = this.shifts;
    ctx.fillStyle = ctx.strokeStyle = palette.you;
    for (let row = 1; row < rows - 1; row++)
      for (let column = 1; column < columns - 1; column++) {
        const tile = row * columns + column;
        const shift = Math.hypot(x[tile], y[tile]);
        if (!shift) continue;
        const center = {
          x: (column - columns / 2 + 0.5) * PITCH + x[tile],
          y: (row - rows / 2 + 0.5) * PITCH + y[tile],
        };
        let size = Math.min(1, 1.1 * (shift / FULL_SHIFT) ** 0.8 - 0.05) * (PITCH - 2);
        for (const hand of hands) size *= clamp(distanceBetween(center, hand) / 5 - 1);
        if (size < 0.8) continue;
        const stretch = x[tile + 1] - x[tile - 1] + y[tile + columns] - y[tile - columns];
        const drawTile = stretch > 0 && size > 2.5 ? drawHollowSquare : drawSquare;
        drawTile(ctx, center.x, center.y, size);
      }
  }
}
