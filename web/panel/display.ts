import { layoutBox } from "../dom";
import type { Context, Reveal } from "../drawing/marks";
import type { CraftState } from "../flight/state";
import type { Box } from "../geometry";

export abstract class Display {
  box: Box = { x: 0, y: 0, width: 0, height: 0 };

  constructor(protected readonly node: HTMLElement) {}

  measure() {
    this.box = layoutBox(this.node);
  }

  follow(_state: CraftState, _seconds: number) {}

  describe() {}

  abstract draw(ctx: Context, reveal: Reveal, seconds: number): void;
}
