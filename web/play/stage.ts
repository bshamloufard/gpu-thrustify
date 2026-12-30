import { element } from "../dom";
import { Field, PX } from "../flight/engine";
import { jets } from "../flight/jets";
import type { FlightSession } from "../flight/session";
import type { gestures } from "./gestures";

const screen = element("screen");
const button = element("body");
export const effects = element<HTMLCanvasElement>("effects");
const ctx = effects.getContext("2d")!;
export const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let ratio = 1;

export function resizeStage() {
  const viewport = visualViewport;
  const width = viewport?.width ?? innerWidth;
  const height = viewport?.height ?? innerHeight;
  ratio = Math.min(devicePixelRatio, 2);
  screen.style.width = width + "px";
  screen.style.height = height + "px";
  screen.style.left = (viewport?.offsetLeft ?? 0) + "px";
  screen.style.top = (viewport?.offsetTop ?? 0) + "px";
  effects.width = width * ratio;
  effects.height = height * ratio;
  return { width, height };
}

function flame(thrust: number) {
  const length = 5 + thrust * 25;
  const gradient = ctx.createLinearGradient(0, 0, length, 0);
  gradient.addColorStop(0, "#ffec96");
  gradient.addColorStop(0.4, "#ff8b23");
  gradient.addColorStop(1, "#fa401000");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(-2, -3);
  ctx.lineTo(length, 0);
  ctx.lineTo(-2, 3);
  ctx.fill();
}

function drawJets(state: Float32Array, activity: number) {
  jets.forEach(({ x, y, angle }, i) => {
    if (state[Field.Broken] & (1 << i)) {
      ctx.fillStyle = "#e93218";
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }
    const thrust = state[Field.Requested + i] * activity;
    if (thrust < 0.025 || reduced.matches) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(((angle + 90) * Math.PI) / 180);
    flame(thrust);
    ctx.restore();
  });
}

export function draw(flight: FlightSession, gesture: ReturnType<typeof gestures>, alpha: number) {
  const { previous, state, payload } = flight;
  const lerp = (i: Field) => previous[i] + alpha * (state[i] - previous[i]);
  const x = lerp(Field.X) * PX;
  const y = -lerp(Field.Y) * PX;
  const delta = state[Field.Angle] - previous[Field.Angle];
  const angle = -previous[Field.Angle] - alpha * Math.atan2(Math.sin(delta), Math.cos(delta));
  const { width, height } = flight;
  screen.classList.toggle("above", y > height / 2 - 96);
  button.style.transform = `translate(${x}px,${y}px) rotate(${angle}rad)`;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  gesture.draw(ctx);
  ctx.translate(x, y);
  ctx.rotate(angle);
  const speed = Math.hypot(state[Field.VelocityX], state[Field.VelocityY]);
  const activity = Math.hypot(x, y) / 48 + speed + Math.abs(state[Field.Spin]);
  drawJets(state, Math.min(1, activity));
  if (payload.mass) {
    ctx.fillStyle = "#aaa";
    ctx.fillRect(payload.x * PX - 7, -payload.y * PX - 7, 14, 14);
  }
  if (state[Field.Contact] && !reduced.matches) {
    ctx.fillStyle = "#999";
    ctx.fillRect(-72, 24, 3, 5);
  }
}
