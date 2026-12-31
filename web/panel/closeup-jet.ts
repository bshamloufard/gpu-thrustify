import { approach, smooth, Spring } from "../animation";
import { exits, nozzles } from "../drawing/craft-shape";
import { drawFlame, type Exit } from "../drawing/flame";
import type { Context } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { isVertical } from "../flight/jets";
import { clamp, type Moving } from "../geometry";
import { HULL_SCALE } from "./closeup-camera";

export const clockwiseOrder = [5, 4, 0, 1, 6, 3, 7, 2];

const NOZZLE_SCALE = 2.5;
const FOLDED_PX = 26;
const RAISED_PX = 7;
const FALL_SECONDS = 1;

const shapes = nozzles.map(({ path }) => new Path2D(path));

type JetLook = {
  broken: boolean;
  unfolded: boolean;
  pointed: boolean;
  size: number;
  flightSeconds: number;
};

export class CloseupJet {
  thrust = 0;
  readonly exit: Exit;
  private readonly unfolding = new Spring(26);
  private readonly raising = new Spring(30);

  constructor(private readonly jet: number) {
    const { x, y } = nozzles[jet];
    const exit = exits[jet];
    this.exit = {
      ...exit,
      x: HULL_SCALE * x + NOZZLE_SCALE * (exit.x - x),
      y: HULL_SCALE * y + NOZZLE_SCALE * (exit.y - y),
    };
  }

  follow(throttle: number, seconds: number) {
    this.thrust += (throttle - this.thrust) * Math.min(1, 2 * approach(24, seconds));
  }

  blowOff(motion: Moving, angle: number) {
    this.unfolding.jump(0);
    return new LooseNozzle(this.jet, motion, angle);
  }

  draw(ctx: Context, look: JetLook, seconds: number) {
    const { broken, size, flightSeconds } = look;
    this.unfolding.target = look.unfolded && !broken ? 1 : 0;
    this.raising.target = look.pointed ? RAISED_PX : 0;
    const raised = this.raising.step(seconds);
    const unfolded = this.unfolding.step(seconds);
    const thrust = clamp(this.thrust) ** 1.3;
    const flame = { thrust, reach: 52, pitch: 6, seconds: flightSeconds, hollow: broken };
    if (thrust > 0.02) drawFlame(ctx, this.exit, flame);
    if (!size) return;
    if (broken) this.drawNozzle(ctx, 0, 1, true);
    if (unfolded > 0) this.drawNozzle(ctx, raised - FOLDED_PX * (1 - unfolded), size, false);
  }

  private drawNozzle(ctx: Context, outPx: number, size: number, hollow: boolean) {
    const { x, y, flipX, flipY } = nozzles[this.jet];
    const { dx, dy } = this.exit;
    ctx.save();
    ctx.translate(HULL_SCALE * x + outPx * dx, HULL_SCALE * y + outPx * dy);
    ctx.scale(NOZZLE_SCALE * flipX * size, NOZZLE_SCALE * flipY * size);
    ctx.fillStyle = ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1 / NOZZLE_SCALE;
    if (hollow) ctx.stroke(shapes[this.jet]);
    else ctx.fill(shapes[this.jet]);
    ctx.restore();
  }
}

export class LooseNozzle {
  private age = 0;
  private readonly spin = (3 + 6 * Math.random()) * (Math.random() < 0.5 ? -1 : 1);

  constructor(
    private readonly jet: number,
    private readonly motion: Moving,
    private angle: number,
  ) {}

  get gone() {
    return this.age >= FALL_SECONDS;
  }

  draw(ctx: Context, seconds: number, gravity: number, scale: number) {
    const { motion, jet } = this;
    this.age += seconds;
    this.angle += this.spin * seconds;
    motion.vy += gravity * seconds;
    motion.x += motion.vx * seconds;
    motion.y += motion.vy * seconds;
    const { flipX, flipY } = nozzles[jet];
    const size = NOZZLE_SCALE * scale * (1 - smooth(this.age / 0.9 - 0.1));
    const middle = isVertical(jet) ? { x: 0, y: 6 } : { x: 6, y: -2 };
    ctx.save();
    ctx.translate(motion.x, motion.y);
    ctx.rotate(this.angle);
    ctx.scale(size * flipX, size * flipY);
    ctx.translate(-middle.x, -middle.y);
    ctx.fillStyle = palette.ink;
    ctx.fill(shapes[jet]);
    ctx.restore();
  }
}
