import { type FlightModule, floats } from "../flight/engine";
import { BUTTON_HEIGHT, BUTTON_WIDTH } from "../flight/units";
import { drawButtonSprite } from "./button-sprite";
import type { World } from "./layout";

const VALUES_PER_COPY = 6;
const CORNER_DISTANCE_PX = 76;
const VISIBLE_SHIFT_PX = 0.125;

type Placement = {
  x: number;
  y: number;
  sin: number;
  cos: number;
};

export class WasmCrowd {
  readonly name = "Wasm · Canvas";
  readonly canvas = document.createElement("canvas");
  private readonly context = this.canvas.getContext("2d")!;
  private readonly sprite = drawButtonSprite(1);
  private count = 0;

  constructor(private readonly module: FlightModule) {
    this.canvas.style.inset = "0";
  }

  reset(worlds: World[]) {
    this.count = worlds.length;
    this.module.crowd(this.count);
    const motion = floats(this.module, this.module.packet(), 6);
    worlds.forEach(({ x, y, vx, vy, angle, spin }, i) => {
      motion.set([x, y, vx, vy, angle, spin]);
      this.module.scatter(i);
    });
  }

  frame(ticks: number, interpolation: number) {
    const { canvas, context } = this;
    const poses = floats(this.module, this.module.crowd_step(ticks), this.count * VALUES_PER_COPY);
    context.resetTransform();
    context.clearRect(0, 0, canvas.width, canvas.height);
    let drawn: Placement | undefined;
    for (let i = 0; i < poses.length; i += VALUES_PER_COPY) {
      const placement = interpolate(poses.subarray(i, i + VALUES_PER_COPY), interpolation);
      if (drawn && looksTheSame(placement, drawn)) continue;
      this.drawButton(placement);
      drawn = placement;
    }
  }

  private drawButton({ x, y, sin, cos }: Placement) {
    const { canvas, context } = this;
    context.setTransform(cos, -sin, sin, cos, canvas.width / 2 + x, canvas.height / 2 - y);
    context.drawImage(this.sprite, -BUTTON_WIDTH / 2, -BUTTON_HEIGHT / 2);
  }
}

function interpolate(poses: Float32Array, interpolation: number): Placement {
  const [lastX, lastY, lastAngle, x, y, angle] = poses;
  const shownAngle = lastAngle + (angle - lastAngle) * interpolation;
  return {
    x: (lastX + (x - lastX) * interpolation) * BUTTON_WIDTH,
    y: (lastY + (y - lastY) * interpolation) * BUTTON_WIDTH,
    sin: Math.sin(shownAngle),
    cos: Math.cos(shownAngle),
  };
}

function looksTheSame(a: Placement, b: Placement) {
  const shift = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const turn = Math.abs(a.sin - b.sin) + Math.abs(a.cos - b.cos);
  return shift + CORNER_DISTANCE_PX * turn < VISIBLE_SHIFT_PX;
}
