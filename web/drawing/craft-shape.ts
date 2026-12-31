import { isVertical, jets } from "../flight/jets";
import type { Exit } from "./flame";

export const nozzles = jets.map(({ x, y }, jet) => {
  const right = Math.sign(x);
  const down = Math.sign(y);
  if (isVertical(jet))
    return { x: 62 * right, y: 24 * down, flipX: 1, flipY: down, path: "M-5 2H5L7 9H-7Z" };
  return {
    x: 72 * right,
    y: 15 * down,
    flipX: right,
    flipY: down,
    path: "M2 5L12.5 2L5.5-10L2-5Z",
  };
});

export const exits: Exit[] = jets.map(({ x, y, angle }, jet) => {
  const right = Math.sign(x);
  const down = Math.sign(y);
  const direction = ((angle + 90) * Math.PI) / 180;
  const place = isVertical(jet) ? { x: 62 * right, y: 33 * down } : { x: 81 * right, y: 11 * down };
  return { ...place, dx: Math.cos(direction), dy: Math.sin(direction) };
});

/** The simulated button lands on this foot, so it comes to rest leaning by two degrees. */
const foot = '<path class="foot" d="M-72 24h5v5h-5Z"/>';

const nozzleGroups = nozzles.map(({ x, y, flipX, flipY, path }, jet) => {
  const kind = isVertical(jet) ? "vertical" : "side";
  const transform = `translate(${x} ${y}) scale(${flipX} ${flipY})`;
  return `<g class="${kind}" transform="${transform}"><path d="${path}"/></g>`;
});

const shapes = [...nozzleGroups, foot].join("");
export const craftSvg = `<svg viewBox="-96 -48 192 96" aria-hidden="true">${shapes}</svg>`;
