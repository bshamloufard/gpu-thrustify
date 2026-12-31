import { smooth, Spring } from "../animation";
import { element } from "../dom";
import type { Reveal } from "../drawing/marks";
import { fitCanvas } from "../drawing/pixels";
import type { Flight } from "../flight/state";
import type { OutcomeGrid } from "../review/outcome-grid";
import { caption } from "./caption";
import { Closeup } from "./closeup";
import type { Display } from "./display";
import { DistanceReading } from "./distance";
import { PanelFrame } from "./frame";
import { History } from "./history";
import { Memory } from "./memory";

export type Page = "closed" | "fly" | "race" | "review";

const SECONDS_PER_DESCRIPTION = 0.1;
const INSET_BESIDE_LABEL = 33;
const CALM_FRAMES_BEFORE_REST = 3;

export class Panel {
  page: Page = "closed";
  readonly closeup = new Closeup();
  readonly history = new History();
  private readonly instruments: Display[] = [new DistanceReading(), new Memory(), this.history];
  private readonly frame = new PanelFrame();
  private readonly outcomesShare = new Spring(15);
  private readonly node = element("panel");
  private readonly content = element("panel-content");
  private readonly toggle = element("panel-toggle");
  private readonly icons = findIcons();
  private readonly ctx = element<HTMLCanvasElement>("panel-canvas").getContext("2d")!;
  private hasArrived = true;
  private calmFrames = 0;
  private descriptionAge = 0;

  constructor(private readonly outcomes: OutcomeGrid) {
    this.node.classList.add("live");
    this.closeup.camera.cornerSize.target = 1;
  }

  get moving() {
    return this.frame.moving;
  }
  get takenFromStage() {
    return this.frame.takenFromStage;
  }

  show(page: Page) {
    const wasOpen = this.isOpen;
    this.page = page;
    const { node, content, frame, outcomesShare, isOpen } = this;
    node.dataset.page = page;
    if (isOpen) node.dataset.content = page;
    frame.setOpen(isOpen);
    outcomesShare.target = page === "review" ? 1 : 0;
    if (!wasOpen) outcomesShare.jump(outcomesShare.target);
    this.closeup.camera.cornerSize.target = page === "race" ? 0 : 1;
    content.classList.add("shown");
    content.inert = !isOpen;
    node.classList.add("moving");
    this.hasArrived = false;
    this.measure();
    this.clipContent();
  }

  setCornerCells(cells: number) {
    this.frame.setCornerCells(cells);
    this.calmFrames = 0;
  }

  measure() {
    const { node, toggle, ctx, frame, closeup } = this;
    const { offsetWidth: width, offsetHeight: height } = node;
    const { offsetWidth: toggleWidth, offsetHeight: cell } = toggle;
    const safeBottom = height - toggle.offsetTop - cell;
    const isBeside = width < element("screen").offsetWidth;
    const isFirst = !frame.layout.width;
    frame.resize({ width, height, cell, toggleWidth, safeBottom, isBeside });
    node.style.setProperty("--toggle-width", toggleWidth + "px");
    fitCanvas(ctx.canvas, { width, height });
    for (const display of [...this.instruments, this.outcomes]) display.measure();
    closeup.camera.measure();
    const { cornerInset } = closeup.camera;
    cornerInset.target = node.classList.contains("used") ? cell / 2 : INSET_BESIDE_LABEL;
    if (isFirst) cornerInset.jump(cornerInset.target);
    this.calmFrames = 0;
  }

  draw(seconds: number, flight: Flight) {
    const { closeup, frame, outcomesShare, instruments } = this;
    const animating = frame.animating || outcomesShare.moving || closeup.camera.moving;
    frame.step(seconds);
    outcomesShare.step(seconds);
    closeup.camera.step(seconds);
    closeup.follow(flight, seconds);
    for (const instrument of instruments) instrument.follow(flight.state, seconds);
    if (!this.hasArrived && !frame.moving) this.arrive();
    const isCalm = this.page === "closed" && !animating && !closeup.burning;
    this.calmFrames = isCalm ? this.calmFrames + 1 : 0;
    if (this.calmFrames > CALM_FRAMES_BEFORE_REST) return;
    this.paint(seconds, flight);
    this.descriptionAge += seconds;
    if (this.descriptionAge < SECONDS_PER_DESCRIPTION) return;
    this.descriptionAge = 0;
    for (const instrument of instruments) instrument.describe();
  }

  private get isOpen() {
    return this.page === "fly" || this.page === "review";
  }

  private arrive() {
    const { classList } = this.node;
    this.hasArrived = true;
    if (!this.isOpen) this.content.classList.remove("shown");
    if (!classList.contains("used")) {
      classList.add("used");
      this.measure();
      this.closeup.hint();
    }
    classList.remove("moving");
    caption.rewrite();
  }

  private paint(seconds: number, flight: Flight) {
    const { ctx, frame, page, isOpen } = this;
    const { width, height } = frame.layout;
    const ratio = ctx.canvas.width / (width || 1);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    frame.clipAndDraw(ctx);
    this.clipContent();
    for (const { node, column } of this.icons)
      node.style.setProperty("--grown", String(frame.revealColumn(column)));
    if (frame.intoPage > 0) this.drawDisplays(seconds);
    ctx.restore();
    const brokenJets = this.outcomes.pointedBrokenJets ?? flight.state.brokenJets;
    const look = { brokenJets, isOpen, isLive: page === "fly" };
    this.closeup.draw(ctx, frame, flight, look, seconds);
  }

  private drawDisplays(seconds: number) {
    const { ctx, frame, instruments, outcomes } = this;
    const { width, height } = frame.layout;
    const outcomesShare = this.outcomesShare.value;
    const displays = outcomesShare < 0.5 ? instruments : [outcomes];
    const wave = 2 * Math.abs(1 - 2 * outcomesShare);
    const diagonal = Math.hypot(width, height);
    const reveal: Reveal = (x, y) => {
      const distance = Math.hypot(width - x, height - y) / diagonal;
      return smooth(wave - distance) * frame.revealMark(x, y);
    };
    for (const display of displays) if (display.box.height) display.draw(ctx, reveal, seconds);
  }

  private clipContent() {
    const { x, y } = this.frame.box;
    this.content.style.clipPath = this.moving ? `inset(${y + 1}px 0 0 ${x + 1}px)` : "";
  }
}

function findIcons() {
  const nodes = document.querySelectorAll<HTMLElement>("#toolbar .icon-button");
  return Array.from(nodes, (node) => {
    return { node, column: Number(getComputedStyle(node).getPropertyValue("--column")) };
  });
}
