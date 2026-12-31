import { approach } from "../animation";
import { element } from "../dom";
import { type Context, drawHollowSquare, drawSquare, type Reveal } from "../drawing/marks";
import { palette } from "../drawing/palette";
import type { CraftState } from "../flight/state";
import { TICKS_PER_SECOND } from "../flight/units";
import { clamp } from "../geometry";
import { Display } from "./display";

const CELLS = 32;
const COLUMNS = 8;
const ADAPTATION_SECONDS = 0.6;

export class Memory extends Display {
  private readonly shown = new Float32Array(CELLS);
  private readonly usual = new Float32Array(CELLS);
  private tick = -1;

  constructor() {
    super(element("memory"));
  }

  override follow({ tick, memory }: CraftState, seconds: number) {
    const passed = (tick - this.tick) / TICKS_PER_SECOND;
    const isOtherFlight = this.tick < 0 || passed < 0 || passed > 0.5;
    this.tick = tick;
    const adaptation = isOtherFlight ? 1 : approach(1 / ADAPTATION_SECONDS, passed);
    const share = approach(24, seconds);
    memory.forEach((value, cell) => {
      this.usual[cell] += (value - this.usual[cell]) * adaptation;
      this.shown[cell] += (value - this.usual[cell] - this.shown[cell]) * share;
    });
  }

  draw(ctx: Context, reveal: Reveal) {
    const { box } = this;
    const pitch = box.width / COLUMNS;
    ctx.fillStyle = ctx.strokeStyle = palette.ink;
    this.shown.forEach((value, cell) => {
      const x = box.x + ((cell % COLUMNS) + 0.5) * pitch;
      const y = box.y + (Math.floor(cell / COLUMNS) + 0.5) * pitch;
      const size = 1 + (pitch - 3) * Math.sqrt(clamp(Math.abs(value) - 0.02));
      const drawCell = value < 0 && size > 3 ? drawHollowSquare : drawSquare;
      drawCell(ctx, x, y, size * reveal(x, y));
    });
  }
}
