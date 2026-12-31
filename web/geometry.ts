export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Box = Point & Size;
export type Moving = Point & { vx: number; vy: number };

export function clamp(value: number, low = 0, high = 1) {
  return Math.min(high, Math.max(low, value));
}

export function mix(from: number, to: number, share: number) {
  return from + (to - from) * share;
}

export function mixPoints(from: Point, to: Point, share: number): Point {
  return { x: mix(from.x, to.x, share), y: mix(from.y, to.y, share) };
}

export function distanceBetween(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function unit({ x, y }: Point): Point {
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}

export function shortestTurn(angle: number) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export class Pose {
  private readonly cos: number;
  private readonly sin: number;

  constructor(
    readonly x = 0,
    readonly y = 0,
    readonly angle = 0,
    readonly scale = 1,
  ) {
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
  }

  rotate({ x, y }: Point): Point {
    return { x: this.cos * x - this.sin * y, y: this.sin * x + this.cos * y };
  }

  fromLocal(point: Point): Point {
    const { x, y } = this.rotate(point);
    return { x: this.x + this.scale * x, y: this.y + this.scale * y };
  }

  toLocal({ x, y }: Point): Point {
    const dx = (x - this.x) / this.scale;
    const dy = (y - this.y) / this.scale;
    return { x: this.cos * dx + this.sin * dy, y: this.cos * dy - this.sin * dx };
  }

  towards({ x, y, angle, scale }: Pose, share: number) {
    const turn = share * shortestTurn(angle - this.angle);
    return new Pose(mix(this.x, x, share), mix(this.y, y, share), this.angle + turn, scale);
  }
}
