import { secondsSince } from "../animation";
import { element } from "../dom";
import type { Context } from "../drawing/marks";
import { Kind, type Send } from "../flight/actions";
import type { CraftState } from "../flight/state";
import { BUTTON_WIDTH, clampToButton, MAX_THROW_SPEED, toPixels } from "../flight/units";
import { distanceBetween, type Point } from "../geometry";
import { haptics } from "../haptics";
import { PointerDrag } from "../input";
import type { Stage } from "../stage/stage";
import { drawThread } from "./thread";

const THROW_WINDOW_MS = 64;
const STEADY_WINDOW_MS = 24;
const REST_MS = 32;
const MIN_THROW_MS = 4;
const MIN_THROW_PX = 3;
const MIN_THROW_SPEED = 0.75;

type HandSample = Point & { time: number };
type Hold = { grip: Point; samples: HandSample[] };
type Release = { grip: Point; reachPx: Point; releasedAt: number };

export class Carry extends PointerDrag {
  private hold?: Hold;
  private release?: Release;

  constructor(
    private readonly stage: Stage,
    private readonly state: CraftState,
    public send: Send,
  ) {
    super(element("power"));
    this.node.addEventListener("click", ({ detail, timeStamp }) => {
      const fromKeyboard = detail === 0;
      if (fromKeyboard) this.send({ kind: Kind.TogglePower }, timeStamp);
    });
    this.node.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  protected start(event: PointerEvent) {
    const hand = this.sample(event);
    const grip = clampToButton(this.state.pose.toLocal(hand));
    this.hold = { grip, samples: [hand] };
    return true;
  }

  protected move(event: PointerEvent) {
    const { hold } = this;
    if (!hold) return;
    const missed = event.getCoalescedEvents?.() ?? [];
    const hand = this.sample(event);
    hold.samples.push(...missed.map((each) => this.sample(each)), hand);
    hold.samples = hold.samples.filter(({ time }) => hand.time - time <= THROW_WINDOW_MS);
    if (this.dragged) this.send({ kind: Kind.Grab, hand, grip: hold.grip }, hand.time);
  }

  protected drop(event: PointerEvent) {
    const { hold } = this;
    if (!hold) return;
    this.hold = undefined;
    const end = this.sample(event);
    haptics.tick();
    if (!this.dragged) return this.send({ kind: Kind.TogglePower }, end.time);
    this.letGo(hold);
    const velocity = throwVelocity(hold.samples, end);
    if (velocity) this.send({ kind: Kind.Fling, velocity }, end.time);
    else this.send({ kind: Kind.Release });
  }

  override cancel() {
    super.cancel();
    if (this.hold && this.dragged) {
      this.letGo(this.hold);
      this.send({ kind: Kind.Release });
    }
    this.hold = undefined;
  }

  draw(ctx: Context) {
    const { hold, release } = this;
    if (hold && this.dragged) drawThread(ctx, this.locateGrip(hold.grip), this.reachPx(hold));
    if (!release) return;
    const { grip, reachPx, releasedAt } = release;
    drawThread(ctx, this.locateGrip(grip), reachPx, secondsSince(releasedAt));
  }

  private sample(event: PointerEvent): HandSample {
    return { ...this.stage.locate(event), time: event.timeStamp };
  }

  private letGo(hold: Hold) {
    const { grip } = hold;
    this.release = { grip, reachPx: this.reachPx(hold), releasedAt: performance.now() };
  }

  private locateGrip(grip: Point) {
    return toPixels(this.state.pose.fromLocal(grip));
  }

  private reachPx({ grip, samples }: Hold): Point {
    const hand = toPixels(samples.at(-1)!);
    const { x, y } = this.locateGrip(grip);
    return { x: hand.x - x, y: hand.y - y };
  }
}

function throwVelocity(samples: HandSample[], end: HandSample): Point | undefined {
  const hasRested = end.time - samples.at(-1)!.time > REST_MS;
  if (hasRested) return;
  const recent = samples.filter(({ time }) => end.time - time <= THROW_WINDOW_MS);
  const start = recent.findLast(({ time }) => end.time - time >= STEADY_WINDOW_MS) ?? recent[0];
  const ms = end.time - start.time;
  const distance = distanceBetween(start, end);
  const speed = (1000 * distance) / ms;
  const isTooShort = ms < MIN_THROW_MS || distance * BUTTON_WIDTH < MIN_THROW_PX;
  if (isTooShort || speed < MIN_THROW_SPEED) return;
  const scale = Math.min(1000 / ms, MAX_THROW_SPEED / distance);
  return { x: (end.x - start.x) * scale, y: (end.y - start.y) * scale };
}
