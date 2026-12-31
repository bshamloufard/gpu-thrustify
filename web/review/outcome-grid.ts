import { element } from "../dom";
import type { Context, Reveal } from "../drawing/marks";
import { Verdict } from "../flight/engine";
import { GRID_SIDE, TILE_COUNT, brokenJetsAt } from "../flight/failure-grid";
import { BUTTON_WIDTH } from "../flight/units";
import type { Size } from "../geometry";
import { arrowDirection } from "../input";
import { caption } from "../panel/caption";
import { Display } from "../panel/display";
import { verdictNames } from "./protocol";
import { Thumbnail } from "./thumbnail";

export class OutcomeGrid extends Display {
  pointedBrokenJets?: number;
  tick = 0;
  size?: Size;
  private readonly thumbnails: Thumbnail[] = Array.from(
    { length: TILE_COUNT },
    (_, index) => new Thumbnail(brokenJetsAt(index)),
  );

  constructor(private readonly choose: (brokenJets: number) => void) {
    super(element("outcomes"));
    const { node } = this;
    node.addEventListener("pointerover", (event) => this.point(event));
    node.addEventListener("pointerleave", (event) => {
      this.pointedBrokenJets = undefined;
      caption.leave(event);
    });
    node.addEventListener("click", ({ target }) => {
      const thumbnail = this.find(target);
      if (thumbnail) this.choose(thumbnail.brokenJets);
    });
    node.addEventListener("keydown", (event) => this.press(event));
  }

  get checked() {
    return this.thumbnails.filter(({ verdict }) => verdict !== undefined).length;
  }
  get recovered() {
    return this.thumbnails.filter(({ verdict }) => verdict === Verdict.Recovered).length;
  }

  clear() {
    this.size = undefined;
    for (const thumbnail of this.thumbnails) thumbnail.clear();
    this.node.replaceChildren(...this.thumbnails.map(({ node }) => node));
  }

  set busy(busy: boolean) {
    this.node.setAttribute("aria-busy", String(busy));
  }

  setOutcome(index: number, verdict: Verdict, poses: Float32Array) {
    this.thumbnails[index].setOutcome(verdict, poses);
  }

  mark(brokenJets: number) {
    for (const thumbnail of this.thumbnails) thumbnail.mark(thumbnail.brokenJets === brokenJets);
  }

  draw(ctx: Context, reveal: Reveal, seconds: number) {
    const { box, size, tick } = this;
    if (!size) return;
    const pitch = box.width / GRID_SIDE;
    const buttonWidth = 0.5 * pitch;
    const flightWidth = Math.max(size.width, size.height) / BUTTON_WIDTH;
    const pxPerButtonWidth = (pitch - 1.2 * buttonWidth) / flightWidth;
    this.thumbnails.forEach((thumbnail, index) => {
      const x = box.x + ((index % GRID_SIDE) + 0.5) * pitch;
      const y = box.y + (Math.floor(index / GRID_SIDE) + 0.5) * pitch;
      const place = { x, y, reveal: reveal(x, y) };
      thumbnail.draw(ctx, { ...place, buttonWidth, pxPerButtonWidth, tick, seconds });
    });
  }

  private find(target: EventTarget | null) {
    const thumbnail = this.thumbnails.find(({ node }) => node === target);
    return thumbnail?.verdict === undefined ? undefined : thumbnail;
  }

  private point({ target }: PointerEvent) {
    const thumbnail = this.find(target);
    this.pointedBrokenJets = thumbnail?.brokenJets;
    if (thumbnail) caption.nameTarget(this.node, () => verdictNames[thumbnail.verdict!]);
    else caption.forgetTarget();
  }

  private press(event: KeyboardEvent) {
    const direction = arrowDirection(event.key);
    const index = this.thumbnails.findIndex(({ node }) => node === event.target);
    if (!direction || index < 0) return;
    event.preventDefault();
    const column = (index % GRID_SIDE) + direction.x;
    const row = Math.floor(index / GRID_SIDE) - direction.y;
    if (Math.min(column, row) < 0 || Math.max(column, row) >= GRID_SIDE) return;
    const { node } = this.thumbnails[row * GRID_SIDE + column];
    node.focus();
    node.click();
  }
}
