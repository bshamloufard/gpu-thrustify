import { FRAME_SECONDS } from "../animation";
import { exits } from "../drawing/craft-shape";
import { palette } from "../drawing/palette";
import type { Load } from "../flight/actions";
import type { Flight } from "../flight/state";
import { toPixels } from "../flight/units";
import { clamp, distanceBetween, type Moving, type Point, type Pose, unit } from "../geometry";
import { findImpact, hullSurface, type Impact, type Surface, wallSurface } from "./impact";
import type { Stage } from "./stage";

const MIN_FELT_JOLT = 200;
const corners = [-72, 72].flatMap((x) => [-24, 24].map((y) => ({ x, y })));

type Moment = {
  pose: Pose;
  velocity: Point;
  brokenJets: number;
  mass: number;
  ball?: Moving;
};

/** All of it is derived from the states of a flight, so replays have the same effects. */
export class FlightEffects {
  ball?: Moving;
  /** At close range a ball hits before any frame has shown it. */
  shot?: { from: Point; velocity: Point };
  /** Something has struck the button, with a power from 0 to 1. */
  onHit?: (power: number) => void;
  private last?: Moment;

  constructor(private readonly stage: Stage) {}

  forget() {
    this.last = undefined;
  }

  show(pose: Pose, { state, load, size }: Flight, origin: Pose, seconds: number) {
    const { last, shot } = this;
    const velocity = toPixels(state.velocity);
    const before = last?.ball ?? (shot && place(origin, shot.from, shot.velocity));
    const ball = state.ball && place(origin, state.ball);
    if (ball && before) {
      ball.vx = seconds ? (ball.x - before.x) / seconds : before.vx;
      ball.vy = seconds ? (ball.y - before.y) / seconds : before.vy;
    }
    this.shot = this.ball = undefined;
    this.last = { pose, velocity, brokenJets: state.brokenJets, mass: load.mass, ball };
    if (!last) return;

    this.shatterJets(state.brokenJets & ~last.brokenJets, pose, velocity);
    this.showLoad(load, last.mass, pose, velocity);
    const change = { x: velocity.x - last.velocity.x, y: velocity.y - last.velocity.y };
    const jolt = Math.hypot(change.x, change.y);
    if (!last.ball && state.touching && jolt > 80) this.raiseDust(pose, change, jolt);
    const walls = wallSurface(origin, size);
    if (jolt > MIN_FELT_JOLT && isPushedOff(walls, pose, change)) this.onHit?.(clamp(jolt / 1500));
    if (!before) return;
    this.ball = ball;
    if (ball) {
      this.moveBall(before, ball, walls, origin.scale);
    } else {
      const hull = hullSurface(last.pose);
      const reach = 12 * origin.scale;
      const impact = findImpact(before, seconds || FRAME_SECONDS, reach, [hull, walls]);
      const power = this.breakBall(before, jolt, impact);
      if (impact?.surface === hull) this.onHit?.(power);
    }
  }

  private shatterJets(lost: number, pose: Pose, velocity: Point) {
    if (lost) this.onHit?.(1);
    exits.forEach((exit, jet) => {
      if (!(lost & (1 << jet))) return;
      const vx = 0.6 * velocity.x + 120 * exit.dx;
      const vy = 0.6 * velocity.y + 120 * exit.dy;
      const { x, y } = pose.fromLocal(exit);
      this.stage.debris.shatter({ x, y, vx, vy, count: 7, size: 9, color: palette.ink });
    });
  }

  private showLoad(load: Load, lastMass: number, pose: Pose, velocity: Point) {
    const { x, y } = pose.fromLocal(toPixels(load));
    if (load.mass > lastMass) this.burst({ x, y }, { x: 0, y: -1 }, 0.25 + 1.2 * load.mass);
    if (load.mass || !lastMass) return;
    const vx = 0.5 * velocity.x;
    const vy = 0.5 * velocity.y - 160;
    const count = 5 + 20 * lastMass;
    this.stage.debris.shatter({ x, y, vx, vy, count, size: 7, color: palette.you });
  }

  private moveBall(before: Moving, ball: Moving, walls: Surface, scale: number) {
    const { stage } = this;
    stage.tiles.drag(stage.toCentered(before), stage.toCentered(ball));
    const hasTurned = ball.vx * before.vx < 0 || ball.vy * before.vy < 0;
    const impact = hasTurned && findImpact(ball, 0, 48 * scale, [walls]);
    if (!impact) return;
    const { direction, force } = rebound(ball, impact.normal);
    this.burst(impact.point, direction, clamp(force / 1500, 0.2));
  }

  private breakBall(ball: Moving, jolt: number, impact?: Impact) {
    const { point, normal } = impact ?? { point: ball, normal: { x: 0, y: 0 } };
    const { direction, force } = rebound(ball, normal);
    const power = clamp(Math.max(force, jolt) / 1500, 0.2);
    if (impact) this.burst(point, direction, power);
    const speed = 0.2 * Math.hypot(ball.vx, ball.vy);
    const vx = speed * direction.x;
    const vy = speed * direction.y;
    const { x, y } = point;
    this.stage.debris.shatter({ x, y, vx, vy, count: 9, size: 9, color: palette.you });
    return power;
  }

  private raiseDust(pose: Pose, change: Point, jolt: number) {
    const facing = ({ x, y }: Point) => -(x * change.x + y * change.y);
    const struckCorner = corners
      .map((corner) => pose.fromLocal(corner))
      .reduce((a, b) => (facing(a) > facing(b) ? a : b));
    const amount = Math.min(1.3, jolt / 450);
    this.stage.exhaust?.puff({ ...struckCorner, radius: 20, amount, speed: Math.min(460, jolt) });
  }

  private burst(point: Point, direction: Point, power: number) {
    this.stage.tiles.burst(this.stage.toCentered(point), direction, power);
  }
}

function place(origin: Pose, point: Point, velocity: Point = { x: 0, y: 0 }): Moving {
  const { x: vx, y: vy } = toPixels(velocity);
  return { ...origin.fromLocal(toPixels(point)), vx: origin.scale * vx, vy: origin.scale * vy };
}

/** A bounce can be over before a frame shows the contact. */
function isPushedOff(walls: Surface, pose: Pose, change: Point) {
  return corners.some((corner) => {
    const point = pose.fromLocal(corner);
    const wall = walls(point);
    const isNear = distanceBetween(point, wall) < 16 * pose.scale;
    return isNear && (pose.x - wall.x) * change.x + (pose.y - wall.y) * change.y > 0;
  });
}

function rebound({ vx, vy }: Moving, normal: Point) {
  const into = Math.min(0, vx * normal.x + vy * normal.y);
  const bounce = unit({ x: vx - 2 * into * normal.x, y: vy - 2 * into * normal.y });
  const direction = { x: bounce.x + normal.x, y: bounce.y + normal.y };
  return { direction, force: -into / 2 };
}
