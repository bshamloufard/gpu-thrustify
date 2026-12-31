import { Spring } from "../animation";
import type { Load } from "../flight/actions";
import { clamp, distanceBetween, type Point } from "../geometry";
import { type Context, drawSquare } from "./marks";

export const LOAD_COLUMNS = 36;
const ROWS = 12;
const TILES_PER_MASS = 121;
export const FULL_MASS_SIDE = Math.sqrt(TILES_PER_MASS) / LOAD_COLUMNS;
const SOFTNESS = 0.85;

const tiles: Point[] = Array.from({ length: LOAD_COLUMNS * ROWS }, (_, tile) => ({
  x: ((tile % LOAD_COLUMNS) + 0.5) / LOAD_COLUMNS - 0.5,
  y: (ROWS / 2 - Math.floor(tile / LOAD_COLUMNS) - 0.5) / LOAD_COLUMNS,
}));

function tileSize(distance: number, radius: number) {
  return clamp((1 - distance / radius) / SOFTNESS);
}

export class LoadTiles {
  radius = 0;
  private readonly mass = new Spring(15);
  private readonly x = new Spring(45);
  private readonly y = new Spring(45);
  private distances = tiles.map(() => 0);
  private growingSeconds = 0;

  step({ x, y, mass }: Load, seconds: number, growing = false) {
    if (!this.mass.value) {
      this.x.jump(x);
      this.y.jump(y);
    }
    if (mass) {
      this.x.target = x;
      this.y.target = y;
    }
    this.mass.target = mass;
    const moving = this.mass.moving || this.x.moving || this.y.moving;
    if (!moving && !growing && !this.growingSeconds) return false;

    const almostGone = this.mass.step(seconds) < 0.02 && !mass;
    if (almostGone) this.mass.jump(0);
    const center = { x: this.x.step(seconds), y: this.y.step(seconds) };
    this.distances = tiles.map((tile) => distanceBetween(tile, center));
    this.radius = this.fitRadius();
    this.growingSeconds = growing ? this.growingSeconds + seconds : 0;
    return true;
  }

  draw(ctx: Context, width: number, drawTile = drawSquare) {
    if (!this.radius) return;
    const pitch = width / LOAD_COLUMNS;
    const fullSize = pitch > 5 ? pitch - 1 : pitch;
    tiles.forEach(({ x, y }, tile) => {
      const size = tileSize(this.distances[tile], this.radius) * this.pulse(this.distances[tile]);
      if (size > 0.04) drawTile(ctx, x * width, -y * width, fullSize * Math.min(1, size));
    });
  }

  private pulse(distance: number) {
    if (!this.growingSeconds) return 1;
    return 1 + 0.25 * Math.sin(70 * distance + 20 * this.growingSeconds);
  }

  private fitRadius() {
    if (!this.mass.value) return 0;
    let low = 0.001;
    let high = 1.5;
    for (let i = 0; i < 18; i++) {
      const radius = (low + high) / 2;
      const area = this.distances.reduce((sum, away) => sum + tileSize(away, radius) ** 2, 0);
      if (area < TILES_PER_MASS * this.mass.value) low = radius;
      else high = radius;
    }
    return high;
  }
}
