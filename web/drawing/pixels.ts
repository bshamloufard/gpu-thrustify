import type { Size } from "../geometry";

export function pixelRatio() {
  return Math.min(devicePixelRatio, 3);
}

/** The nearest pixel edge. The nudge makes equal cells round the same way. */
export function snapToPixel(px: number, ratio = pixelRatio()) {
  return Math.round(px * ratio + 1e-4) / ratio;
}

export function fitCanvas(canvas: HTMLCanvasElement, { width, height }: Size) {
  const ratio = pixelRatio();
  const pixels = { width: Math.round(width * ratio), height: Math.round(height * ratio) };
  const fits = canvas.width === pixels.width && canvas.height === pixels.height;
  if (!fits) Object.assign(canvas, pixels);
  return !fits;
}
