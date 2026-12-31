import type { Context } from "../drawing/marks";
import { Numeral } from "../drawing/numeral";
import { palette } from "../drawing/palette";
import { Playback } from "../flight/playback";
import { CraftState } from "../flight/state";
import { DEADLINE_TICKS, TICKS_PER_SECOND } from "../flight/units";
import { clamp, type Point } from "../geometry";
import type { Craft } from "../stage/craft";

export class Lane extends Playback {
  private readonly timer = new Numeral();

  constructor(
    readonly craft: Craft,
    readonly name: string,
  ) {
    super();
  }

  hold(at: Point) {
    this.run = undefined;
    this.state = CraftState.waiting(at);
  }

  drawTimer(ctx: Context, corner: Point, tick: number, size: number, seconds: number) {
    const flown = clamp(tick, 0, this.run?.finishTick ?? DEADLINE_TICKS) / TICKS_PER_SECOND;
    const place = { x: corner.x + 24, y: corner.y + 24, pitch: 8 };
    ctx.fillStyle = palette.ink;
    this.timer.draw(ctx, flown.toFixed(2), place, seconds, () => size);
  }
}
