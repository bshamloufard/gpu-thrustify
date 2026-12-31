import type { Moving } from "../geometry";
import { type Context, drawSquare } from "./marks";

const MAX_CHIPS = 240;

type Chip = Moving & { size: number; age: number; lifetime: number; color: string };
type Break = Moving & { count: number; size: number; color: string };

export class Debris {
  private chips: Chip[] = [];

  clear() {
    this.chips = [];
  }

  shatter({ x, y, vx, vy, count, size, color }: Break) {
    const spread = 80 + 0.4 * Math.hypot(vx, vy);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * 2 * Math.PI;
      const speed = spread * Math.sqrt(Math.random());
      this.chips.push({
        x,
        y,
        vx: vx + speed * Math.cos(angle),
        vy: vy + speed * Math.sin(angle),
        size: size * (0.45 + 0.55 * Math.random()),
        age: 0,
        lifetime: 0.4 + 0.5 * Math.random(),
        color,
      });
    }
  }

  draw(ctx: Context, seconds: number, gravity: number, height: number) {
    for (const chip of this.chips) {
      chip.age += seconds;
      chip.vy += gravity * seconds;
      chip.x += chip.vx * seconds;
      chip.y += chip.vy * seconds;
      if (chip.y > height || chip.y < 0) {
        chip.y = chip.y < 0 ? 0 : height;
        chip.vy *= -0.4;
        chip.vx *= 0.6;
      }
      ctx.fillStyle = chip.color;
      drawSquare(ctx, chip.x, chip.y, chip.size * (1 - chip.age / chip.lifetime));
    }
    this.chips = this.chips.filter(({ age, lifetime }) => age < lifetime).slice(-MAX_CHIPS);
  }
}
