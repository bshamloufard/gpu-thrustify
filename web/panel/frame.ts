import { Glide, smooth } from "../animation";
import type { Context } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { snapToPixel } from "../drawing/pixels";
import { type Box, clamp, mix, type Size } from "../geometry";

type Layout = Size & {
  cell: number;
  toggleWidth: number;
  safeBottom: number;
  isBeside: boolean;
};

/** Opens along the window's edge, then into the page, and closes the other way around. */
export class PanelFrame {
  layout: Layout = { width: 0, height: 0, cell: 0, toggleWidth: 0, safeBottom: 0, isBeside: true };
  private isOpen = false;
  private readonly edgeGlide = new Glide();
  private readonly pageGlide = new Glide();
  private readonly cornerWidth = new Glide();
  private cornerCells = 1;

  get alongEdge() {
    return clamp(this.edgeGlide.value);
  }
  get intoPage() {
    return clamp(this.pageGlide.value);
  }
  get moving() {
    return this.edgeGlide.moving || this.pageGlide.moving;
  }
  get animating() {
    return this.moving || this.cornerWidth.moving;
  }

  get box(): Box {
    const { layout, alongEdge, intoPage } = this;
    const [across, up] = layout.isBeside ? [intoPage, alongEdge] : [alongEdge, intoPage];
    const width = mix(this.cornerWidth.value, layout.width, across);
    const height = mix(layout.cell + layout.safeBottom, layout.height, up);
    const x = snapToPixel(layout.width - width);
    const y = snapToPixel(layout.height - height);
    return { x, y, width, height };
  }

  get takenFromStage() {
    const { width, height } = this.box;
    if (this.layout.isBeside) return { right: Math.round(width * this.alongEdge), bottom: 0 };
    return { right: 0, bottom: Math.round(height * this.alongEdge) };
  }

  setOpen(isOpen: boolean) {
    if (isOpen === this.isOpen) return;
    this.isOpen = isOpen;
    const { edgeGlide, pageGlide } = this;
    if (isOpen) {
      edgeGlide.moveTo(1, 0.26, { launchSpeed: 2 });
      pageGlide.moveTo(1, 0.42, { wait: 0.09 * (1 - edgeGlide.value), launchSpeed: 0.5 });
    } else {
      pageGlide.moveTo(0, 0.32, { launchSpeed: 0.5 });
      edgeGlide.moveTo(0, 0.24, { wait: 0.2 * pageGlide.value, launchSpeed: 0.8 });
    }
  }

  setCornerCells(cells: number) {
    this.cornerCells = cells;
    if (!this.isOpen) this.cornerWidth.moveTo(this.findCornerWidth(), 0.26, { launchSpeed: 1 });
  }

  resize(layout: Layout) {
    this.layout = layout;
    if (!this.cornerWidth.value) this.cornerWidth.jump(this.findCornerWidth());
  }

  step(seconds: number) {
    this.edgeGlide.step(seconds);
    this.pageGlide.step(seconds);
    this.cornerWidth.step(seconds);
    if (this.intoPage === 1) this.cornerWidth.jump(this.findCornerWidth());
  }

  clipAndDraw(ctx: Context) {
    const { x, y } = this.box;
    const { width, height, isBeside } = this.layout;
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    ctx.fillStyle = palette.paper;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = palette.ink;
    if (isBeside || x > 0) ctx.fillRect(x, y, 1, height);
    if (!isBeside || y > 0) ctx.fillRect(x, y, width, 1);
  }

  revealMark(x: number, y: number) {
    const { width, height, cell, safeBottom, isBeside } = this.layout;
    if (isBeside) return revealBehindEdge(this.intoPage, x, width - cell);
    const startOnceCraftHasPassed = 0.6;
    const distance = height - safeBottom - cell;
    return revealBehindEdge(this.intoPage, y, distance, startOnceCraftHasPassed);
  }

  revealColumn(column: number) {
    const { width, cell, isBeside } = this.layout;
    const left = (width - 8 * cell) / (isBeside ? 1 : 2);
    const progress = isBeside ? this.intoPage : this.alongEdge;
    return revealBehindEdge(progress, left + (column - 0.75) * cell, width - cell);
  }

  private findCornerWidth() {
    return this.layout.toggleWidth + (this.cornerCells - 1) * this.layout.cell;
  }
}

function revealBehindEdge(progress: number, place: number, distance: number, earliest = 0.12) {
  const start = clamp(1 - (place - 6) / distance, earliest, 0.96);
  return smooth((progress - start) / Math.min(0.22, 1 - start));
}
