import { element } from "../dom";
import { type Context, drawHollowSquare, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { DEADLINE_TICKS } from "../flight/units";
import { clamp } from "../geometry";
import { PointerDrag } from "../input";
import type { Stage } from "../stage/stage";

const MARGIN = 8;
const MIN_PITCH = 9;
const BOTTOM_MARGIN = 12;

export class Timeline extends PointerDrag<HTMLInputElement> {
  constructor(
    private readonly stage: Stage,
    private readonly seek: (tick: number) => void,
  ) {
    super(element("timeline"));
    this.node.addEventListener("input", () => seek(this.node.valueAsNumber));
  }

  set tick(tick: number) {
    this.node.value = String(tick);
  }

  set hidden(hidden: boolean) {
    this.node.hidden = hidden;
  }

  draw(ctx: Context, tick: number) {
    const progress = clamp(tick / DEADLINE_TICKS);
    const y = this.stage.area.height - BOTTOM_MARGIN;
    const marks = Math.floor(this.length / MIN_PITCH);
    ctx.fillStyle = palette.ink;
    for (let mark = 0; mark <= marks; mark++) {
      const x = MARGIN + (mark * this.length) / marks;
      drawSquare(ctx, x, y, mark / marks <= progress ? 5 : 2);
    }
    const x = MARGIN + progress * this.length;
    ctx.fillStyle = ctx.strokeStyle = palette.you;
    drawSquare(ctx, x, y, 11);
    if (this.node.matches(":focus-visible")) drawHollowSquare(ctx, x, y, 19);
  }

  protected start(event: PointerEvent) {
    event.preventDefault();
    this.node.focus({ preventScroll: true });
    this.move(event);
    return true;
  }

  protected move({ clientX }: PointerEvent) {
    const progress = clamp((clientX - this.stage.area.x - MARGIN) / this.length);
    this.seek(Math.round(progress * DEADLINE_TICKS));
  }

  protected drop() {}

  private get length() {
    return this.stage.area.width - 2 * MARGIN;
  }
}
