import type { Moving, Point } from "../geometry";

const MAX_SAMPLE_GAP_MS = 100;

export class PointerWind {
  private motion: Moving = { x: 0, y: 0, vx: 0, vy: 0 };
  private time = 0;

  constructor() {
    window.addEventListener("pointermove", ({ clientX: x, clientY: y, timeStamp }) => {
      const { motion } = this;
      const ms = timeStamp - this.time;
      const isContinued = ms > 0 && ms < MAX_SAMPLE_GAP_MS;
      const vx = isContinued ? (1000 * (x - motion.x)) / ms : motion.vx;
      const vy = isContinued ? (1000 * (y - motion.y)) / ms : motion.vy;
      this.motion = { x, y, vx, vy };
      this.time = timeStamp;
    });
  }

  take(area: Point): Moving | undefined {
    const { x, y, vx, vy } = this.motion;
    this.motion = { x, y, vx: 0, vy: 0 };
    if (vx || vy) return { x: x - area.x, y: y - area.y, vx, vy };
    return;
  }
}
