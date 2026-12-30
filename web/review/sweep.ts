import { element } from "../dom";
import { DEADLINE, DT, loadWeights } from "../flight/engine";
import { canAnimate, createGPU, type GPUWorld, type GPUCrowd } from "../gpu";

const watch = element<HTMLButtonElement>("watch");
const canvas = element<HTMLCanvasElement>("sweepView");
const grid = element("grid");
let device: GPUCrowd | undefined;
let animation = 0;
let version = 0;

export function stopSweep() {
  version++;
  cancelAnimationFrame(animation);
  device?.destroy();
  device = undefined;
  canvas.hidden = true;
  grid.hidden = false;
  watch.disabled = false;
  watch.textContent = "Watch all 256";
}

export function offerSweep(world: GPUWorld) {
  watch.hidden = !navigator.gpu;
  watch.onclick = () => (device ? stopSweep() : startSweep(world));
}

async function startSweep(world: GPUWorld) {
  const current = version;
  watch.disabled = true;
  watch.textContent = "Starting WebGPU…";
  try {
    const weights = await loadWeights();
    if (current !== version) return;
    const gpu = await createGPU(canvas, weights, () => {
      if (device === gpu) stopSweep();
    });
    if (current !== version) {
      gpu.destroy();
      return;
    }
    device = gpu;
    if (!canAnimate(gpu)) throw Error("Software adapter");
    gpu.reset([world], true);
    grid.hidden = true;
    canvas.hidden = false;
    watch.disabled = false;
    watch.textContent = "Back to results";
    const start = performance.now();
    let done = 0;
    function animate(now: number) {
      const elapsed = Math.max(0, now - start) / DT;
      const steps = Math.min(DEADLINE - done, 12, Math.floor(elapsed) - done);
      if (steps > 0) {
        done += steps;
        gpu.frame(steps, Math.min(1, elapsed - done));
      }
      if (done < DEADLINE) animation = requestAnimationFrame(animate);
      else stopSweep();
    }
    animation = requestAnimationFrame(animate);
  } catch {
    if (current !== version) return;
    stopSweep();
    watch.hidden = true;
    element("gpuNote").textContent = "WebGPU unavailable. Individual replays still work.";
  }
}
