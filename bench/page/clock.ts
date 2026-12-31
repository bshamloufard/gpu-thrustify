import { log } from "./session";

const IDLE_FRAMES = 50;

export const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function recordClock() {
  const gaps: number[] = [];
  let previous = await nextFrame();
  for (let i = 0; i < IDLE_FRAMES; i++) {
    const time = await nextFrame();
    gaps.push(time - previous);
    previous = time;
  }
  const webgl = document.createElement("canvas").getContext("webgl2");
  const debugInfo = webgl?.getExtension("WEBGL_debug_renderer_info");
  await log("clock", {
    ua: navigator.userAgent,
    renderer: debugInfo && webgl?.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL),
    gaps,
    iso: crossOriginIsolated,
    dpr: devicePixelRatio,
  });
  const ordered = gaps.toSorted((a, b) => a - b);
  return 1000 / ordered[IDLE_FRAMES / 2];
}
