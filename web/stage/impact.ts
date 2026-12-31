import { BUTTON_HEIGHT, BUTTON_WIDTH } from "../flight/units";
import { clamp, type Moving, type Point, type Pose, type Size, unit } from "../geometry";

export type Surface = (point: Point) => Point;
export type Impact = { point: Point; normal: Point; surface: Surface };

export function findImpact(ball: Moving, seconds: number, reach: number, surfaces: Surface[]) {
  for (let share = 0; share < 1.25; share += 0.1) {
    const x = ball.x + ball.vx * seconds * share;
    const y = ball.y + ball.vy * seconds * share;
    for (const surface of surfaces) {
      const point = surface({ x, y });
      const away = { x: x - point.x, y: y - point.y };
      if (Math.hypot(away.x, away.y) < reach) return { point, normal: unit(away), surface };
    }
  }
  return;
}

export function hullSurface(pose: Pose): Surface {
  return (point) => {
    const { x, y } = pose.toLocal(point);
    return pose.fromLocal({
      x: clamp(x, -BUTTON_WIDTH / 2, BUTTON_WIDTH / 2),
      y: clamp(y, -BUTTON_HEIGHT / 2, BUTTON_HEIGHT / 2),
    });
  };
}

export function wallSurface({ x, y, scale }: Pose, { width, height }: Size): Surface {
  const right = (scale * width) / 2;
  const bottom = (scale * height) / 2;
  return (point) => {
    const dx = point.x - x;
    const dy = point.y - y;
    return right - Math.abs(dx) < bottom - Math.abs(dy)
      ? { x: dx < 0 ? x - right : x + right, y: point.y }
      : { x: point.x, y: dy < 0 ? y - bottom : y + bottom };
  };
}
