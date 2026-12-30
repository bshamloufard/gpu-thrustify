import { element } from "../dom";
import { type Flight, type Load, PX, view } from "../flight/engine";
import { releaseState } from "./layout";
import { buttonSprite } from "./resources";
import { canAnimate, createGPU, type GPUCrowd } from "./runtime";

function scatter(count: number, width: number, height: number) {
  // Both backends start from the same deterministic sequence.
  let seed = 17;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  const spanX = Math.max(0, width / PX - 1.2);
  const spanY = Math.max(0, height / PX - 1.2);
  return Array.from({ length: count }, () => ({
    x: (random() - 0.5) * spanX,
    y: (random() - 0.5) * spanY,
    angle: random() * 6 - 3,
    spin: random() * 12 - 6,
    vx: random() * 6 - 3,
    vy: random() * 6 - 3,
  }));
}

export class Crowd {
  readonly ready: Promise<void>;
  private gpu?: GPUCrowd;
  private copies = 0;
  private readonly backend = element("backend");
  private readonly canvas = element<HTMLCanvasElement>("fleet");
  private readonly fallback = document.createElement("canvas");
  private readonly sprite = buttonSprite(1);

  constructor(
    private readonly wasm: Flight,
    weights: Float32Array,
    notify: (msg: string) => void,
  ) {
    this.canvas.after(this.fallback);
    this.fallback.style.cssText = "position:absolute;inset:0";
    const lost = () => {
      this.gpu = undefined;
      if (!this.copies) return;
      this.clear();
      notify("Graphics device lost. Copies cleared, main flight unaffected.");
    };
    this.ready = createGPU(this.canvas, weights, lost)
      .then((gpu) => {
        if (canAnimate(gpu)) this.gpu = gpu;
        else gpu.destroy();
      })
      .catch(() => undefined);
  }

  private clear() {
    this.copies = 0;
    this.canvas.hidden = this.fallback.hidden = true;
    this.backend.textContent = "Wasm";
    this.wasm.crowd(0);
  }

  reset(count: number, width: number, height: number, state: Float32Array, load: Load) {
    this.clear();
    if (count === 1) return;
    // The original remains a separate HTML button on the main Wasm simulation.
    this.copies = count - 1;
    const poses = scatter(this.copies, width, height);
    const canvas = this.gpu ? this.canvas : this.fallback;
    canvas.width = width;
    canvas.height = height;
    canvas.hidden = false;
    if (this.gpu) {
      const shared = {
        ...releaseState(state),
        width,
        height,
        loadX: load.x,
        loadY: load.y,
        mass: load.mass,
      };
      this.gpu.reset(poses.map((pose) => ({ ...shared, ...pose })));
      this.backend.textContent = this.gpu.software ? "WebGPU · software" : "WebGPU";
      return;
    }
    this.wasm.crowd(this.copies);
    const packet = view(this.wasm, this.wasm.packet(), 6);
    poses.forEach(({ x, y, vx, vy, angle, spin }, i) => {
      packet.set([x, y, vx, vy, angle, spin]);
      this.wasm.scatter(i);
    });
    this.backend.textContent = "Wasm · Canvas";
  }

  draw(steps: number, alpha: number) {
    if (!this.copies) return;
    if (this.gpu) {
      this.gpu.frame(steps, alpha);
      return;
    }
    const data = view(this.wasm, this.wasm.crowd_step(steps), this.copies * 6);
    const ctx = this.fallback.getContext("2d")!;
    const { width, height } = this.fallback;
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    const lerp = (i: number) => data[i] + (data[i + 3] - data[i]) * alpha;
    // Rasterize once when every corner differs by less than 1/8 CSS px.
    let lastX = Infinity,
      lastY = Infinity,
      lastS = 0,
      lastC = 0;
    for (let i = 0; i < data.length; i += 6) {
      const angle = lerp(i + 2),
        s = Math.sin(angle),
        c = Math.cos(angle);
      const x = lerp(i) * PX,
        y = lerp(i + 1) * PX;
      const difference =
        Math.abs(x - lastX) +
        Math.abs(y - lastY) +
        76 * (Math.abs(s - lastS) + Math.abs(c - lastC));
      if (difference < 0.125) continue;
      lastX = x;
      lastY = y;
      lastS = s;
      lastC = c;
      ctx.setTransform(c, -s, s, c, width / 2 + x, height / 2 - y);
      ctx.drawImage(this.sprite, -PX / 2, -PX / 6);
    }
  }
}
