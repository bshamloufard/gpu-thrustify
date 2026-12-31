import { element } from "../dom";
import { type Context, drawSquare, type Reveal } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { snapToPixel } from "../drawing/pixels";
import type { Kind } from "../flight/actions";
import type { CraftState } from "../flight/state";
import { TICKS_PER_SECOND } from "../flight/units";
import { type Box, clamp, type Pose } from "../geometry";
import { caption } from "./caption";
import { Display } from "./display";

const COLUMNS = 64;
const TICKS_PER_SAMPLE = TICKS_PER_SECOND / 60;
const TICKS_PER_COLUMN = 5 * TICKS_PER_SAMPLE;
const TICKS_SHOWN = COLUMNS * TICKS_PER_COLUMN;
const TICKS_BETWEEN_ACTIONS = TICKS_PER_SECOND / 3;
const NEAREST_PX = 0.5;
const DOUBLINGS_SHOWN = 11;
const MOST_FUEL = 4.5;

type Sample = { tick: number; pose: Pose; distancePx: number; fuel: number };
type Column = { distancePx: number; fuel: number; samples: number };
type Chart = { pitch: number; rowsAbove: number; rowsBelow: number; line: number };
type Stack = { x: number; line: number; step: number; rows: number; value: number };

export class History extends Display {
  private samples: Sample[] = [];
  private actionTicks: number[] = [];
  private lastAction?: { kind: Kind; tick: number };
  private pointedShare?: number;

  constructor() {
    super(element("history"));
    const point = (event: PointerEvent) => this.point(event);
    const stopPointing = () => {
      this.pointedShare = undefined;
      caption.forgetTarget();
    };
    this.node.addEventListener("pointerdown", point);
    this.node.addEventListener("pointermove", point);
    this.node.addEventListener("pointerleave", stopPointing);
    this.node.addEventListener("pointercancel", stopPointing);
  }

  get pointedSample() {
    const now = this.samples.at(-1);
    if (this.pointedShare === undefined || !now) return;
    const tick = now.tick - (1 - this.pointedShare) * TICKS_SHOWN;
    const sample = this.samples.find((sample) => sample.tick >= tick) ?? now;
    return { ...sample, secondsAgo: (now.tick - sample.tick) / TICKS_PER_SECOND };
  }

  clear() {
    this.samples = [];
    this.actionTicks = [];
  }

  addAction(kind: Kind, tick: number) {
    const { lastAction } = this;
    this.lastAction = { kind, tick };
    const continuesLast =
      kind === lastAction?.kind && tick - lastAction.tick < TICKS_BETWEEN_ACTIONS;
    const newest = this.actionTicks.at(-1) ?? -Infinity;
    if (!continuesLast && tick - newest > TICKS_PER_COLUMN) this.actionTicks.push(tick);
  }

  addSample(state: CraftState) {
    const { tick, pose, distancePx, command } = state;
    const newest = this.samples.at(-1)?.tick ?? -Infinity;
    if (tick < newest) this.clear();
    else if (tick < newest + TICKS_PER_SAMPLE) return;
    const thrust = command.reduce((sum, value, jet) => sum + (state.isBroken(jet) ? 0 : value), 0);
    this.samples.push({ tick, pose, distancePx, fuel: thrust * clamp(state.unrest()) });
    const oldest = tick - TICKS_SHOWN;
    this.samples = this.samples.filter((sample) => sample.tick >= oldest);
    this.actionTicks = this.actionTicks.filter((action) => action >= oldest);
  }

  override describe() {
    if (this.pointedShare !== undefined) caption.update();
  }

  draw(ctx: Context, reveal: Reveal) {
    const chart = fitChart(this.box);
    const now = (this.samples.at(-1)?.tick ?? 0) / TICKS_PER_COLUMN;
    this.drawColumns(ctx, reveal, chart, now);
    this.drawActions(ctx, reveal, chart, now);
  }

  private drawColumns(ctx: Context, reveal: Reveal, chart: Chart, now: number) {
    const { pitch, rowsAbove, rowsBelow, line } = chart;
    const pointedColumn = Math.floor((this.pointedShare ?? -1) * COLUMNS);
    this.summarize(Math.floor(now)).forEach(({ distancePx, fuel, samples }, column) => {
      const x = this.box.x + (column + 1) * pitch - (now % 1) * pitch;
      ctx.fillStyle = palette.ink;
      drawSquare(ctx, x, line - pitch / 2, reveal(x, line));
      if (!samples) return;
      const doublings = Math.log2(Math.max(distancePx, NEAREST_PX / 2) / NEAREST_PX);
      const height = (doublings * rowsAbove) / DOUBLINGS_SHOWN;
      const depth = ((fuel / samples) * rowsBelow) / MOST_FUEL;
      if (column === pointedColumn) ctx.fillStyle = palette.you;
      drawStack(ctx, reveal, { x, line, step: -pitch, rows: rowsAbove, value: height });
      ctx.fillStyle = palette.heat;
      drawStack(ctx, reveal, { x, line, step: pitch, rows: rowsBelow, value: depth });
    });
  }

  private drawActions(ctx: Context, reveal: Reveal, chart: Chart, now: number) {
    const { pitch, rowsAbove, rowsBelow, line } = chart;
    const { box } = this;
    ctx.fillStyle = palette.you;
    for (const tick of this.actionTicks) {
      const x = box.x + box.width - (now - tick / TICKS_PER_COLUMN) * pitch;
      const height = (rowsAbove + rowsBelow) * pitch * reveal(x, line);
      if (x > box.x) ctx.fillRect(snapToPixel(x), line - rowsAbove * pitch, 1, height);
    }
  }

  private point({ clientX }: PointerEvent) {
    const { left, width } = this.node.getBoundingClientRect();
    this.pointedShare = clamp((clientX - left) / width, 0, 0.999);
    caption.nameTarget(this.node, () => {
      if (!this.pointedSample) return "";
      const { distancePx, secondsAgo } = this.pointedSample;
      return `${Math.round(distancePx)} px, ${secondsAgo.toFixed(1)} s ago`;
    });
  }

  private summarize(newestColumn: number) {
    const columns: Column[] = Array.from({ length: COLUMNS }, () => {
      return { distancePx: 0, fuel: 0, samples: 0 };
    });
    const oldestColumn = newestColumn - COLUMNS + 1;
    for (const { tick, distancePx, fuel } of this.samples) {
      const column = columns[Math.floor(tick / TICKS_PER_COLUMN) - oldestColumn];
      if (!column) continue;
      column.distancePx = Math.max(column.distancePx, distancePx);
      column.fuel += fuel;
      column.samples++;
    }
    return fillSkippedColumns(columns);
  }
}

function fitChart(box: Box): Chart {
  const pitch = box.width / COLUMNS;
  const rows = Math.floor(box.height / pitch);
  const rowsAbove = Math.min(12, Math.round(rows * 0.7));
  const rowsBelow = Math.min(5, rows - rowsAbove);
  return { pitch, rowsAbove, rowsBelow, line: box.y + box.height - rowsBelow * pitch };
}

function drawStack(ctx: Context, reveal: Reveal, { x, line, step, rows, value }: Stack) {
  for (let row = 0; row < Math.min(rows, value); row++) {
    const y = line + (row + 0.5) * step;
    const size = (Math.abs(step) - 1) * Math.sqrt(Math.min(1, value - row));
    drawSquare(ctx, x, y, size * reveal(x, y));
  }
}

function fillSkippedColumns(columns: Column[]) {
  const newestFilled = columns.findLastIndex(({ samples }) => samples);
  for (let i = 1; i < newestFilled; i++)
    if (!columns[i].samples) columns[i] = { ...columns[i - 1] };
  return columns;
}
