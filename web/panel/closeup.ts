import { reducedMotion, smooth } from "../animation";
import { Debris } from "../drawing/debris";
import { FULL_MASS_SIDE, LoadTiles } from "../drawing/load-tiles";
import { type Context, drawAt, drawHollowSquare, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { snapToPixel } from "../drawing/pixels";
import { type Load, noLoad, TAP_MASS } from "../flight/actions";
import { jets } from "../flight/jets";
import type { Flight } from "../flight/state";
import { TICKS_PER_SECOND } from "../flight/units";
import { clamp, distanceBetween, type Point, Pose } from "../geometry";
import { CloseupCamera, HULL_WIDTH } from "./closeup-camera";
import { CloseupJet, clockwiseOrder, type LooseNozzle } from "./closeup-jet";
import type { PanelFrame } from "./frame";

const HULL_HEIGHT = HULL_WIDTH / 3;
const FALL_ACCELERATION = 1400;
const HINT_SECONDS = 0.9;
const MAX_PLAIN_WIDTH = 70;

type Look = { brokenJets: number; isOpen: boolean; isLive: boolean };

export class Closeup {
  pointedJet?: number;
  pointer?: Point;
  hand?: "adds" | "holds" | "removes";
  readonly camera = new CloseupCamera();
  private readonly jets = jets.map((_, jet) => new CloseupJet(jet));
  private readonly loadTiles = new LoadTiles();
  private readonly offeredTiles = new LoadTiles();
  private readonly debris = new Debris();
  private looseNozzles: LooseNozzle[] = [];
  private last = { brokenJets: 0, load: noLoad, tick: 0 };
  private hintAge = Infinity;

  get burning() {
    return this.jets.some(({ thrust }) => thrust > 0.01);
  }

  hint() {
    this.hintAge = 0;
  }

  locate(point: Point): Point {
    const { x, y } = this.camera.pose.toLocal(point);
    return { x: x / HULL_WIDTH, y: -y / HULL_WIDTH };
  }

  isOnLoad(place: Point, load: Load) {
    return load.mass > 0 && distanceBetween(place, load) < Math.max(0.09, this.loadTiles.radius);
  }

  follow({ state }: Flight, seconds: number) {
    const effort = clamp(state.unrest());
    this.jets.forEach((jet, index) => jet.follow(state.command[index] * effort, seconds));
  }

  draw(ctx: Context, frame: PanelFrame, flight: Flight, look: Look, seconds: number) {
    const { state, load } = flight;
    this.camera.follow(state, frame, seconds);
    const { x, y, angle, scale } = this.camera.pose;
    if (scale <= 0.01) return;
    this.breakOff(flight, look);
    this.loadTiles.step(load, seconds, this.hand === "adds");
    this.offeredTiles.step(this.offerLoad(load, seconds), seconds);
    const hull = new Pose(snapToPixel(x), snapToPixel(y), angle, scale);
    drawAt(ctx, hull, () => {
      this.drawJets(ctx, frame.intoPage, flight, look, seconds);
      drawHull(ctx, state.powered, Math.max(3, 1 / scale));
    });
    drawAt(ctx, new Pose(hull.x, hull.y, angle), () =>
      this.drawLoad(ctx, load, HULL_WIDTH * scale),
    );

    const gravity = -FALL_ACCELERATION * Math.sign(state.gravity);
    this.debris.draw(ctx, seconds, gravity, frame.layout.height);
    for (const nozzle of this.looseNozzles) nozzle.draw(ctx, seconds, gravity, scale);
    this.looseNozzles = this.looseNozzles.filter((nozzle) => !nozzle.gone);
  }

  private drawJets(ctx: Context, intoPage: number, { state }: Flight, look: Look, seconds: number) {
    const jetsPassed = look.isOpen ? (9 * (intoPage - 0.72)) / 0.28 : 0;
    const flightSeconds = reducedMotion.matches ? 0 : state.tick / TICKS_PER_SECOND;
    const size = smooth(2.2 * intoPage - 1.2);
    this.jets.forEach((jet, index) => {
      const broken = (look.brokenJets & (1 << index)) !== 0;
      const unfolded = jetsPassed > clockwiseOrder[index];
      const pointed = index === this.pointedJet;
      jet.draw(ctx, { broken, unfolded, pointed, size, flightSeconds }, seconds);
    });
  }

  private drawLoad(ctx: Context, { x, y, mass }: Load, width: number) {
    ctx.fillStyle = ctx.strokeStyle = palette.you;
    if (width <= MAX_PLAIN_WIDTH) {
      drawSquare(ctx, x * width, -y * width, width * FULL_MASS_SIDE * Math.sqrt(mass));
      return;
    }
    this.offeredTiles.draw(ctx, width, drawHollowSquare);
    this.loadTiles.draw(ctx, width, this.hand === "removes" ? drawHollowSquare : drawSquare);
  }

  private offerLoad(load: Load, seconds: number): Load {
    this.hintAge += seconds;
    const place = this.pointer && !this.hand && this.locate(this.pointer);
    if (place && isOnHull(place) && !this.isOnLoad(place, load))
      return { ...place, mass: TAP_MASS };
    if (this.hintAge >= HINT_SECONDS) return noLoad;
    return { x: 0.8 * smooth(this.hintAge / HINT_SECONDS) - 0.4, y: 0, mass: TAP_MASS };
  }

  private breakOff({ state, load }: Flight, { brokenJets, isLive }: Look) {
    const { last } = this;
    this.last = { brokenJets, load, tick: state.tick };
    if (!isLive || reducedMotion.matches) return;
    this.jets.forEach((jet, index) => {
      if (brokenJets & ~last.brokenJets & (1 << index)) this.blowOff(jet);
    });
    const hasRestarted = state.tick < last.tick;
    if (last.load.mass && !load.mass && !hasRestarted) this.shatterLoad(last.load, state.gravity);
  }

  private shatterLoad(load: Load, gravity: number) {
    const local = { x: load.x * HULL_WIDTH, y: -load.y * HULL_WIDTH };
    const { x, y } = this.camera.pose.fromLocal(local);
    const vy = 220 * Math.sign(gravity);
    const count = 6 + 30 * load.mass;
    this.debris.shatter({ x, y, vx: 0, vy, count, size: 9, color: palette.you });
  }

  private blowOff(jet: CloseupJet) {
    const { pose } = this.camera;
    const { x, y } = pose.fromLocal(jet.exit);
    const direction = pose.rotate({ x: jet.exit.dx, y: jet.exit.dy });
    const vx = 260 * direction.x;
    const vy = 260 * direction.y;
    this.looseNozzles.push(jet.blowOff({ x, y, vx, vy }, pose.angle));
    const chips = { count: 10, size: 10, color: palette.ink };
    this.debris.shatter({ x, y, vx: 0.7 * vx, vy: 0.7 * vy, ...chips });
  }
}

function drawHull(ctx: Context, powered: boolean, lineWidth: number) {
  ctx.fillStyle = powered ? palette.ink : palette.paper;
  ctx.fillRect(-HULL_WIDTH / 2, -HULL_HEIGHT / 2, HULL_WIDTH, HULL_HEIGHT);
  if (powered) return;
  const width = HULL_WIDTH - lineWidth;
  const height = HULL_HEIGHT - lineWidth;
  ctx.strokeStyle = palette.ink;
  ctx.lineWidth = lineWidth;
  ctx.strokeRect(-width / 2, -height / 2, width, height);
}

function isOnHull({ x, y }: Point) {
  return Math.abs(x) <= 1 / 2 && Math.abs(y) <= 1 / 6;
}
