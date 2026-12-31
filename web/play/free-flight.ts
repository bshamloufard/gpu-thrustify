import { reducedMotion } from "../animation";
import type { App } from "../app";
import { element } from "../dom";
import { drawHullOutline } from "../drawing/marks";
import { Kind, type Send, TAP_MASS } from "../flight/actions";
import type { Engine } from "../flight/engine";
import { jets } from "../flight/jets";
import { LiveFlight } from "../flight/live-flight";
import type { Recording } from "../flight/recording";
import type { CraftState } from "../flight/state";
import { Timings } from "../flight/timings";
import { fromPixels, TICK_MS, TICKS_PER_DECISION, TICKS_PER_SECOND } from "../flight/units";
import { clamp, type Point } from "../geometry";
import { Crowd } from "../gpu/crowd";
import { haptics } from "../haptics";
import { arrowDirection, hasModifier, isShortcut } from "../input";
import { Mode } from "../mode";
import { caption } from "../panel/caption";
import type { Carry } from "./carry";
import { Slingshot } from "./slingshot";

/** stage.css puts the button in the middle of such a window. */
export const START_SIZE = { width: 160, height: 160 };
const COPIES = [1, 16, 64, 256, 512];
const BLAST_SPEED = 4;
const KEY_THROW_SPEED = 4;
const SURPRISE_SPEED = 5.5;
const TICKS_PER_REDUCED_MOTION_FRAME = TICKS_PER_SECOND / 10;
const kindsThatResetCopies = [Kind.ReverseGravity, Kind.BreakJets, Kind.Load];

export class FreeFlight extends Mode {
  readonly flight: LiveFlight;
  readonly timings = new Timings();
  private readonly screen = element("screen");
  private readonly slingshot: Slingshot;
  private wasGrabbed = false;
  private copies = 1;
  private crowd?: Crowd;
  private recordingBeforePanel?: Recording;

  constructor(
    app: App,
    private readonly engine: Engine,
    state: CraftState,
    private readonly carry: Carry,
  ) {
    super(app);
    this.flight = new LiveFlight(engine, state);
    this.slingshot = new Slingshot(app.stage, engine, state, carry, this.apply);
    app.craft.effects.onHit = (power) => {
      if (app.mode === this) haptics.hit(power);
    };
    window.addEventListener("blur", () => this.cancel());
    document.addEventListener("visibilitychange", () => {
      this.flight.resetClock();
      this.cancel();
    });
    document.addEventListener("keydown", (event) => this.press(event));
    const cancelOnOtherPointer = ({ isPrimary }: PointerEvent) => {
      if (!isPrimary || this.slingshot.aimsByKey) this.cancel();
    };
    document.addEventListener("pointerdown", cancelOnOtherPointer, true);
  }

  enter() {
    this.app.craft.node.inert = false;
    haptics.setStage(true);
    this.app.craft.glide();
    this.flight.resetClock();
  }

  leave() {
    this.cancel();
    this.app.craft.node.inert = true;
    haptics.setStage(false);
    this.paused = false;
    this.setCopies(1);
  }

  start() {
    const size = this.app.stage.area;
    this.flight.start(reducedMotion.matches ? size : START_SIZE);
    if (!reducedMotion.matches) this.flight.apply({ kind: Kind.Resize, size });
    this.app.update();
  }

  restart() {
    const { stage, craft, panel } = this.app;
    this.cancel();
    this.paused = false;
    this.recordingBeforePanel = undefined;
    this.flight.start(stage.area);
    this.timings.forgetInput();
    panel.history.clear();
    stage.clear();
    craft.glide();
    this.setCopies(1);
    this.app.update();
  }

  record() {
    return this.recordingBeforePanel ?? this.flight.record();
  }

  readonly apply: Send = (action, time = performance.now()) => {
    const { kind } = action;
    const { app, flight } = this;
    this.recordingBeforePanel = undefined;
    flight.apply(action);
    this.timings.addInput(time, flight.state.tick);
    const isStillGrabbed = kind === Kind.Grab && this.wasGrabbed;
    this.wasGrabbed = kind === Kind.Grab;
    if (!isStillGrabbed) app.panel.history.addAction(kind, flight.state.tick);
    if (kind === Kind.Shot && !reducedMotion.matches) app.craft.effects.shot = action;
    if (kind !== Kind.Grab) app.update();
    if (kindsThatResetCopies.includes(kind)) this.resetCopies();
  };

  knock(grip: Point, velocity: Point) {
    this.apply({ kind: Kind.Grab, hand: this.flight.state.pose.fromLocal(grip), grip });
    this.apply({ kind: Kind.Fling, velocity });
  }

  override toggleJet(jet: number) {
    const { state } = this.flight;
    this.apply({ kind: Kind.BreakJets, brokenJets: state.brokenJets ^ (1 << jet) });
    if (!state.isBroken(jet)) return;
    const angle = state.angle - (jets[jet].angle * Math.PI) / 180;
    const velocity = { x: -BLAST_SPEED * Math.sin(angle), y: BLAST_SPEED * Math.cos(angle) };
    this.knock(fromPixels(jets[jet]), velocity);
  }

  shootBall() {
    this.slingshot.demonstrate();
  }

  surprise() {
    if (!this.flight.state.powered) this.apply({ kind: Kind.TogglePower });
    const jet = Math.floor(Math.random() * jets.length);
    const mass = Math.random() < 0.5 ? TAP_MASS : 2 * TAP_MASS;
    const angle = Math.random() * 2 * Math.PI;
    const velocity = { x: SURPRISE_SPEED * Math.cos(angle), y: SURPRISE_SPEED * Math.sin(angle) };
    this.apply({ kind: Kind.BreakJets, brokenJets: 1 << jet });
    this.apply({ kind: Kind.Load, load: { x: Math.random() < 0.5 ? -0.5 : 0.5, y: 0, mass } });
    this.apply({ kind: Kind.Throw, velocity });
  }

  step() {
    this.advanceAndDraw(TICKS_PER_DECISION, 1, 0, performance.now());
  }

  async setCopies(count: number) {
    if (!COPIES.includes(count)) return;
    this.copies = count;
    if (count > 1) {
      this.crowd ??= new Crowd(this.engine, (text) => caption.say(text));
      await this.crowd.ready;
    }
    if (this.copies === count) this.crowd?.reset(count, this.flight);
  }

  override resize() {
    const { stage, panel } = this.app;
    const { width, height } = this.flight.size;
    if (stage.area.width === width && stage.area.height === height) return;
    const recording = panel.moving ? this.record() : undefined;
    if (!panel.moving) this.cancel();
    this.flight.apply({ kind: Kind.Resize, size: stage.area });
    this.recordingBeforePanel = recording;
    if (!panel.moving) this.resetCopies();
  }

  animate(seconds: number, time: number) {
    const { flight, paused } = this;
    const ticks = flight.takeDueTicks(time, paused);
    if (reducedMotion.matches && !this.isDueInReducedMotion(ticks)) {
      flight.advance(ticks);
      return false;
    }
    const interpolation = ticks ? clamp(flight.unsimulatedMs / TICK_MS) : 1;
    this.advanceAndDraw(ticks, interpolation, paused ? 0 : seconds, time);
    return true;
  }

  private isDueInReducedMotion(ticks: number) {
    const { flight, timings, slingshot, paused, app } = this;
    const answersInput = slingshot.aiming || paused || app.panel.moving || timings.hasWaitingInput;
    return answersInput || (flight.state.tick + ticks) % TICKS_PER_REDUCED_MOTION_FRAME < ticks;
  }

  private advanceAndDraw(ticks: number, interpolation: number, seconds: number, time: number) {
    const { flight } = this;
    const { stage, craft, panel } = this.app;
    flight.advance(ticks);
    const { state, size } = flight;
    if (ticks) panel.history.addSample(state);
    this.crowd?.frame(ticks, interpolation);
    this.screen.toggleAttribute("data-shot", !!state.ball);
    craft.pointedJet = panel.closeup.pointedJet;
    const { pointedSample } = panel.history;
    const shownInterpolation = state.touching ? 1 : interpolation;
    stage.draw({
      actors: [{ craft, flight, middle: { x: size.width / 2, y: size.height / 2 } }],
      interpolation: shownInterpolation,
      seconds,
      drawOnFlight: (ctx) => {
        if (pointedSample) drawHullOutline(ctx, pointedSample.pose);
        this.carry.draw(ctx);
        this.slingshot.draw(ctx);
      },
    });
    const poseAgeMs = flight.unsimulatedMs + (1 - shownInterpolation) * TICK_MS;
    this.timings.markDrawn(time - poseAgeMs, ticks > 0);
  }

  private resetCopies() {
    if (this.copies > 1) this.setCopies(this.copies);
  }

  private cancel() {
    this.carry.cancel();
    this.slingshot.cancel();
  }

  private press(event: KeyboardEvent) {
    if (event.key === "Escape") this.cancel();
    if (this.app.mode === this && this.handleKey(event)) event.preventDefault();
  }

  private handleKey(event: KeyboardEvent) {
    const { slingshot } = this;
    const { key, target, timeStamp, repeat } = event;
    const direction = arrowDirection(key);
    const isOnStage = target === document.body || this.app.craft.node.contains(target as Node);
    if (slingshot.aimsByKey && key === "Enter") {
      slingshot.fire(timeStamp);
    } else if (slingshot.aimsByKey && direction) {
      slingshot.steer(direction);
    } else if (isShortcut(event, "r")) {
      this.restart();
    } else if (isOnStage && isShortcut(event, "b")) {
      if (slingshot.aimByKey()) caption.say("Arrows aim. Enter fires.");
    } else if (isOnStage && direction && !repeat && !hasModifier(event)) {
      const velocity = { x: KEY_THROW_SPEED * direction.x, y: KEY_THROW_SPEED * direction.y };
      this.apply({ kind: Kind.Throw, velocity }, timeStamp);
    } else {
      return false;
    }
    return true;
  }
}
