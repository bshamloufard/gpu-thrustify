import { reducedMotion, smooth } from "../animation";
import type { App } from "../app";
import { element, onClick } from "../dom";
import type { Context } from "../drawing/marks";
import { palette } from "../drawing/palette";
import {
  BUTTON_WIDTH,
  DEADLINE_TICKS,
  fromPixels,
  TICKS_PER_SECOND,
  toPixels,
} from "../flight/units";
import { clamp, type Point } from "../geometry";
import { Mode } from "../mode";
import { caption } from "../panel/caption";
import { drawThread } from "../play/thread";
import { Craft } from "../stage/craft";
import { Lane } from "./lane";
import { RaceSimulation } from "./simulation";
import { Thrower } from "./thrower";

const SPLIT_SECONDS = 0.4;
const FIRST_DELAY_SECONDS = 0.7;
const MIN_THROW_DISTANCE = 0.07;
const FIRST_THROW_CLEAR_OF_TIMERS = { x: 2.1, y: 1.1 };

export class Race extends Mode {
  private readonly arena = element("arena");
  private readonly rivalNode = createRivalNode();
  private readonly thrower = new Thrower(this.arena, this);
  private readonly lanes: Lane[];
  private simulation?: RaceSimulation;
  private playing?: { seconds: number; speed: number };
  private released?: { from: Point; age: number };
  private split = 0;

  constructor(app: App) {
    super(app);
    const rival = new Craft(app.stage, this.rivalNode);
    this.lanes = [new Lane(app.craft, "20 KB"), new Lane(rival, "1.3 KB")];
    onClick("again", () => this.throwFromAnywhere());
    onClick("slow", () => this.play({ speed: 0.5 }));
  }

  get flight() {
    return this.lanes[0];
  }
  get isLoaded() {
    return !!this.simulation;
  }

  enter() {
    const { craft, stage } = this.app;
    this.arena.hidden = false;
    craft.node.after(this.rivalNode);
    this.split = 0;
    this.playing = undefined;
    for (const lane of this.lanes) {
      lane.hold({ x: 0, y: 0 });
      lane.craft.label = lane.name;
      lane.craft.glide(craft);
    }
    stage.clear();
    this.start(this.clampToHalf(FIRST_THROW_CLEAR_OF_TIMERS), FIRST_DELAY_SECONDS);
  }

  leave() {
    this.arena.hidden = true;
    this.thrower.cancel();
    this.paused = false;
    this.rivalNode.remove();
    caption.setRestingText();
  }

  override togglePause() {
    if (this.isOver) this.play();
    else if (this.playing) super.togglePause();
  }

  animate(seconds: number) {
    this.split = Math.min(1, this.split + seconds / SPLIT_SECONDS);
    const { playing } = this;
    const step = this.paused ? 0 : seconds * (playing?.speed ?? 1);
    if (playing) this.advance(playing, step);
    const tick = playing ? Math.floor(playing.seconds * TICKS_PER_SECOND) : 0;
    this.app.stage.draw({
      actors: this.lanes.map((lane, half) => ({
        craft: lane.craft,
        flight: lane,
        middle: this.middleOf(half),
        holdProgress: lane.holdProgressAt(tick),
      })),
      seconds: step,
      wallY: this.app.stage.area.height / 2,
      drawOnFlight: (ctx) => this.drawArena(ctx, tick, seconds),
    });
    return true;
  }

  stop() {
    this.playing = undefined;
    this.pause(false);
    caption.setRestingText();
    for (const { craft } of this.lanes) craft.glide();
  }

  hold(at: Point) {
    for (const lane of this.lanes) lane.hold(at);
  }

  throwFrom(from: Point) {
    if (Math.hypot(from.x, from.y) <= MIN_THROW_DISTANCE) return this.throwFromAnywhere();
    this.released = { from, age: 0 };
    this.start(from);
  }

  throwFromAnywhere() {
    const { width, height } = this.app.stage.viewport;
    const angle = 2 * Math.PI * Math.random();
    const x = (Math.cos(angle) * width) / (2 * BUTTON_WIDTH);
    const y = (Math.sin(angle) * height) / (4 * BUTTON_WIDTH);
    this.start(this.clampToHalf({ x, y }));
  }

  halfOf({ clientY }: PointerEvent) {
    const { y, height } = this.app.stage.area;
    return clientY - y > height / 2 ? 1 : 0;
  }

  locate({ clientX, clientY }: PointerEvent, half: number) {
    const { x, y } = this.app.stage.area;
    const middle = this.middleOf(half);
    return this.clampToHalf(fromPixels({ x: clientX - x - middle.x, y: clientY - y - middle.y }));
  }

  private get resultSeconds() {
    const ticks = this.lanes.map(({ run }) => run?.finishTick ?? DEADLINE_TICKS);
    return Math.max(...ticks) / TICKS_PER_SECOND;
  }

  private get isOver() {
    return !!this.playing && this.playing.seconds > this.resultSeconds;
  }

  private middleOf(half: number): Point {
    const { width, height } = this.app.stage.area;
    return { x: width / 2, y: (height * (2 * half + 1)) / 4 };
  }

  private clampToHalf({ x, y }: Point): Point {
    const { width, height } = this.app.stage.viewport;
    const right = (width / 2 - 90) / BUTTON_WIDTH;
    const top = (height / 4 - 50) / BUTTON_WIDTH;
    return { x: clamp(x, -right, right), y: clamp(y, -top, top) };
  }

  private async start(from: Point, delay = 0) {
    try {
      this.simulation ??= await RaceSimulation.load();
    } catch {
      caption.say("The race did not load");
      return;
    }
    if (this.arena.hidden || this.thrower.held) return;
    const { width, height } = this.app.stage.viewport;
    const runs = this.simulation.run(from, { width, height: height / 2 });
    this.lanes.forEach((lane, half) => (lane.run = runs[half]));
    this.play({ delay });
  }

  private play({ speed = 1, delay = 0 } = {}) {
    if (!this.flight.run) return;
    this.pause(false);
    const skipsToEnd = reducedMotion.matches && speed === 1;
    this.playing = { seconds: skipsToEnd ? this.resultSeconds : -delay, speed };
    for (const lane of this.lanes) {
      lane.seek(0);
      lane.craft.glide();
    }
    caption.setRestingText();
  }

  private advance(playing: { seconds: number }, step: number) {
    const wasOver = this.isOver;
    playing.seconds += step;
    if (!wasOver && this.isOver) caption.setRestingText(describeResult(this.lanes));
    for (const lane of this.lanes) lane.seek(Math.floor(playing.seconds * TICKS_PER_SECOND));
  }

  private drawArena(ctx: Context, tick: number, seconds: number) {
    const { width, height } = this.app.stage.area;
    const reach = (width / 2) * (reducedMotion.matches ? 1 : smooth(this.split));
    ctx.fillStyle = palette.ink;
    ctx.fillRect(-reach, Math.round(height / 4) - 0.5, 2 * reach, 1);
    const finishTicks = this.lanes.map(({ run }) => run?.finishTick ?? Infinity);
    this.lanes.forEach((lane, half) => {
      ctx.save();
      ctx.translate(0, (half * height) / 2);
      const isLoser = this.isOver && finishTicks[half] > Math.min(...finishTicks);
      const corner = { x: -width / 2, y: -height / 4 };
      lane.drawTimer(ctx, corner, tick, isLoser ? 0.5 : 1, seconds);
      this.drawPull(ctx, half);
      ctx.restore();
    });
    if (this.released) this.released.age += seconds;
  }

  private drawPull(ctx: Context, half: number) {
    const { stage } = this.app;
    const pull = this.thrower.held ? { from: this.thrower.held, age: 0 } : this.released;
    if (!pull) return;
    const handPx = drawThread(ctx, { x: 0, y: 0 }, toPixels(pull.from), pull.age);
    stage.tiles.pull(stage.toCentered(this.middleOf(half)), handPx);
  }
}

function createRivalNode() {
  const node = document.createElement("div");
  node.className = "craft";
  node.innerHTML = '<div class="hull"></div>';
  return node;
}

function describeResult([big, small]: Lane[]) {
  const bigFinish = big.run?.finishTick;
  const smallFinish = small.run?.finishTick;
  if (!bigFinish && !smallFinish) return "Neither made it";
  if (!bigFinish || !smallFinish) return `Only ${(bigFinish ? big : small).name} made it`;
  if (bigFinish === smallFinish) return "A perfect tie";
  const winner = bigFinish < smallFinish ? big : small;
  const margin = Math.abs(bigFinish - smallFinish) / TICKS_PER_SECOND;
  return `${winner.name} wins by ${margin.toFixed(margin < 0.01 ? 3 : 2)} s`;
}
