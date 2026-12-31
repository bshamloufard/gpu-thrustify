import { reducedMotion, secondsSince, smooth } from "../animation";
import type { Context } from "../drawing/marks";
import { Kind, type Send } from "../flight/actions";
import type { Engine } from "../flight/engine";
import type { CraftState } from "../flight/state";
import { BUTTON_WIDTH, fromPixels, toPixels } from "../flight/units";
import { mixPoints, type Point, unit } from "../geometry";
import { haptics } from "../haptics";
import { dragSlop, PointerDrag } from "../input";
import type { Stage } from "../stage/stage";
import { drawBall, drawPath, MAX_SHOT_SPEED, pullShot, type Shot, shotAt } from "./aim";
import type { Carry } from "./carry";
import { drawThread, threadLeft } from "./thread";

type Aim = {
  shot: Shot;
  startedAt: number;
  wasPulled?: boolean;
  notch?: number;
  isOnTarget?: boolean;
  keyTarget?: Point;
  demoHand?: Point;
};

type Release = { ball: Point; pullPx: Point; releasedAt: number; isCalledOff: boolean };

const NOTCHES = 4;
const zero: Point = { x: 0, y: 0 };

export class Slingshot extends PointerDrag {
  private aim?: Aim;
  private shownShot?: Shot;
  private release?: Release;

  constructor(
    private readonly stage: Stage,
    private readonly engine: Engine,
    private readonly state: CraftState,
    private readonly carry: Carry,
    private readonly send: Send,
  ) {
    super(stage.effectsCanvas);
    this.node.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  get aiming() {
    return !!this.aim;
  }
  get aimsByKey() {
    return !!this.aim?.keyTarget;
  }

  protected start(event: PointerEvent) {
    if (!this.begin({ from: this.stage.locate(event), velocity: zero })) return false;
    this.node.classList.add("aiming");
    return true;
  }

  protected move(event: PointerEvent) {
    const { aim, stage } = this;
    if (!aim) return;
    aim.shot = pullShot(aim.shot.from, stage.locate(event), dragSlop(event), stage.area);
    aim.wasPulled ||= !!aim.shot.pullPx;
    const { x, y } = aim.shot.velocity;
    const notch = Math.floor((NOTCHES * Math.hypot(x, y)) / MAX_SHOT_SPEED + 0.01);
    if (notch !== (aim.notch ?? 0)) haptics.tick();
    aim.notch = notch;
  }

  protected drop(event: PointerEvent) {
    this.move(event);
    const { aim } = this;
    if (aim?.shot.pullPx) return this.fire(event.timeStamp);
    this.cancel();
    if (aim && !aim.wasPulled) this.demonstrate(aim.shot.from);
  }

  override cancel() {
    super.cancel();
    if (this.shownShot) this.letGo(this.shownShot, true);
    this.aim = this.shownShot = undefined;
    this.node.classList.remove("aiming");
  }

  demonstrate(from = this.pickDemoStart()) {
    const { x, y } = unit({ x: from.x - this.state.x, y: from.y - this.state.y });
    const reach = 130 / BUTTON_WIDTH;
    const demoHand = { x: from.x + reach * x, y: from.y + reach * y };
    this.begin({ from, velocity: zero }, { demoHand });
  }

  aimByKey() {
    if (this.aimsByKey) this.aim = undefined;
    return this.begin(shotAt(zero, this.stage.area), { keyTarget: zero });
  }

  steer({ x, y }: Point) {
    const { aim } = this;
    if (!aim?.keyTarget) return;
    aim.keyTarget = { x: aim.keyTarget.x + x / 5, y: aim.keyTarget.y + y / 5 };
    aim.shot = shotAt(aim.keyTarget, this.stage.area);
  }

  fire(time = performance.now()) {
    const { shot } = this.aim!;
    haptics.tick();
    this.carry.cancel();
    this.cancel();
    const from = this.letGo(shot, false);
    if (from) this.send({ kind: Kind.Shot, from, velocity: shot.velocity }, time);
  }

  draw(ctx: Context) {
    const { aim, state } = this;
    this.drawRelease(ctx);
    const age = aim ? secondsSince(aim.startedAt) : 0;
    if (aim?.demoHand) {
      const { from } = aim.shot;
      const progress = reducedMotion.matches ? 1 : smooth(age / 0.5);
      aim.shot = pullShot(from, mixPoints(from, aim.demoHand, progress), 0, this.stage.area);
    }
    this.shownShot = aim?.shot;
    if (state.ball) drawBall(ctx, state.ball);
    else if (aim) this.drawShot(ctx, aim.shot, age);
    if (aim?.demoHand && (age > 0.6 || reducedMotion.matches)) this.fire();
  }

  private begin(shot: Shot, by?: Pick<Aim, "keyTarget" | "demoHand">) {
    if (this.aim || this.state.ball || this.carry.holding) return false;
    this.aim = { shot, startedAt: performance.now(), ...by };
    return true;
  }

  private letGo({ from, pullPx = zero }: Shot, isCalledOff: boolean) {
    const ball = this.engine.launchPoint(from);
    if (ball) this.release = { ball, pullPx, releasedAt: performance.now(), isCalledOff };
    return ball;
  }

  private drawRelease(ctx: Context) {
    if (!this.release) return;
    const { ball, pullPx, releasedAt, isCalledOff } = this.release;
    const age = secondsSince(releasedAt);
    this.drawPull(ctx, ball, pullPx, age);
    if (isCalledOff) drawBall(ctx, ball, threadLeft(age));
  }

  private drawShot(ctx: Context, { from, velocity, pullPx }: Shot, age: number) {
    const path = this.engine.predictShot(from, velocity);
    if (!path) return;
    this.feelTarget(path.hits);
    const [ball] = path.points;
    if (pullPx) this.drawPull(ctx, ball, pullPx);
    drawPath(ctx, path, Math.hypot(velocity.x, velocity.y), age);
    drawBall(ctx, ball, smooth(age / 0.12));
  }

  private feelTarget(isOnTarget: boolean) {
    const aim = this.aim!;
    if (isOnTarget && aim.isOnTarget === false && this.holding) haptics.tick();
    aim.isOnTarget = isOnTarget;
  }

  private drawPull(ctx: Context, ball: Point, pullPx: Point, age = 0) {
    const tie = toPixels(ball);
    this.stage.tiles.pull(tie, drawThread(ctx, tie, pullPx, age));
  }

  private pickDemoStart() {
    const { width, height } = this.stage.area;
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = side * (0.24 + 0.1 * Math.random()) * width;
    const y = (0.35 - 0.5 * Math.random()) * height;
    return fromPixels({ x, y });
  }
}
