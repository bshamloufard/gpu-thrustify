import { element } from "../dom";
import type { Context, Reveal } from "../drawing/marks";
import { Numeral } from "../drawing/numeral";
import { palette } from "../drawing/palette";
import type { CraftState } from "../flight/state";
import { Display } from "./display";

export class DistanceReading extends Display {
  private readonly numeral = new Numeral();
  private text = "";

  constructor() {
    super(element("distance"));
  }

  override follow({ distancePx }: CraftState) {
    this.text =
      distancePx < 9.95 ? distancePx.toFixed(1) : String(Math.min(9999, Math.round(distancePx)));
  }

  draw(ctx: Context, reveal: Reveal, seconds: number) {
    const { x, y, height } = this.box;
    ctx.fillStyle = palette.ink;
    this.numeral.draw(ctx, this.text, { x, y, pitch: height / 7 }, seconds, reveal);
  }

  override describe() {
    this.node.setAttribute("aria-label", this.text + " px from center");
  }
}
