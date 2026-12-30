import { type Flight, PX, view } from "../flight/engine";

export type Point = { x: number; y: number };
export type Shot = {
  from: Point;
  velocity: Point;
  pull?: { power: number; limit: number };
};
const red = "#e93218";
const radius = 9;
const maxSpeed = 12;
const turn = 2 * Math.PI;

export function pull(from: Point, handle: Point, slop: number): Shot {
  const x = from.x - handle.x;
  const y = from.y - handle.y;
  const distance = Math.hypot(x, y);
  if (distance <= slop) return { from, velocity: { x: 0, y: 0 } };
  const v = visualViewport;
  const shortSide = Math.min(v?.width ?? innerWidth, v?.height ?? innerHeight);
  const limit = Math.min(120, Math.max(80, Math.round(shortSide / 4)));
  const power = Math.min(1, (distance * PX) / limit);
  const scale = (maxSpeed * power) / distance;
  return {
    from,
    velocity: { x: x * scale, y: y * scale },
    pull: { power, limit },
  };
}

export function keyboardShot(target: Point): Shot {
  const from = {
    x: (-0.32 * (visualViewport?.width ?? innerWidth)) / PX,
    y: (-0.32 * (visualViewport?.height ?? innerHeight)) / PX,
  };
  const x = target.x - from.x;
  const y = target.y - from.y;
  const scale = maxSpeed / Math.max(0.1, Math.hypot(x, y));
  return { from, velocity: { x: x * scale, y: y * scale } };
}

export function launchPoint(wasm: Flight, from: Point) {
  const address = wasm.aim(from.x, from.y, 0, 0);
  if (!address) return;
  const [, , x, y] = view(wasm, address, 4);
  return { x, y };
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x * PX, -y * PX, r, 0, turn);
}

export function drawBall(ctx: CanvasRenderingContext2D, x: number, y: number) {
  circle(ctx, x, y, radius);
  ctx.fillStyle = red;
  ctx.fill();
}

function drawPower(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  velocity: Point,
  power: number,
  limit: number,
) {
  const full = power === 1;
  const length = limit * power;
  const angle = Math.atan2(velocity.y, -velocity.x);

  // The end tick stays fixed while the handle fills the available distance.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#c5c5c5";
  ctx.beginPath();
  ctx.moveTo(length, 0);
  ctx.lineTo(limit, 0);
  ctx.moveTo(limit, -6);
  ctx.lineTo(limit, 6);
  ctx.stroke();
  ctx.lineWidth = 1.5 + 2 * power;
  ctx.strokeStyle = red;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(length, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(length, 0, 5, 0, turn);
  ctx.fillStyle = full ? red : "white";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Keep the reading beside the origin, clear of the pull and the flight path.
  const dx = -36 * Math.sin(angle);
  const dy = 31 * Math.cos(angle);
  const edgeX = (visualViewport?.width ?? innerWidth) / 2 - 22;
  const edgeY = (visualViewport?.height ?? innerHeight) / 2 - 12;
  const flip = Math.abs(cx + dx) > edgeX || Math.abs(cy + dy) > edgeY;
  const x = Math.max(-edgeX, Math.min(edgeX, cx + (flip ? -dx : dx)));
  const y = Math.max(-edgeY, Math.min(edgeY, cy + (flip ? -dy : dy)));
  const label = full ? "MAX" : Math.min(99, Math.round(power * 100)) + "%";
  ctx.font = "bold 14px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "white";
  ctx.strokeText(label, x, y);
  ctx.fillStyle = full ? "#da280e" : "#191919";
  ctx.fillText(label, x, y);
}

export function drawAim(ctx: CanvasRenderingContext2D, wasm: Flight, shot: Shot) {
  const { from, velocity, pull } = shot;
  const address = wasm.aim(from.x, from.y, velocity.x, velocity.y);
  if (!address) return;
  const [count, hit] = view(wasm, address, 2);
  const path = view(wasm, address + 8, 2 * count);
  const end = path.length - 2;
  const speed = Math.hypot(velocity.x, velocity.y);

  ctx.save();
  if (pull) {
    drawPower(ctx, path[0] * PX, -path[1] * PX, velocity, pull.power, pull.limit);
  }
  if (end > 0) {
    // Equal time spacing shows speed, including the loss after a bank.
    const stride = 2 * Math.max(4, Math.ceil(14 / speed));
    ctx.fillStyle = red;
    for (let i = stride; i < end; i += stride) {
      if (Math.hypot(path[i] - path[0], path[i + 1] - path[1]) * PX < 14) continue;
      if (hit && Math.hypot(path[i] - path[end], path[i + 1] - path[end + 1]) * PX < 13) continue;
      ctx.globalAlpha = 0.8 - ((hit ? 0.38 : 0.74) * i) / end;
      circle(ctx, path[i], path[i + 1], 1.65);
      ctx.fill();
    }
    if (hit) {
      ctx.globalAlpha = 0.7;
      circle(ctx, path[end], path[end + 1], radius);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = red;
      ctx.stroke();
    }
  }
  ctx.restore();
  drawBall(ctx, path[0], path[1]);
}
