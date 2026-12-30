import { element } from "../dom";
import { DEADLINE, HZ, PX } from "../flight/engine";
import type { Throw, Track } from "../flight/race";

export const seconds = (ticks: number) => (ticks / HZ).toFixed(2) + " s";

export class Lane {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly time: HTMLElement;
  private readonly status: HTMLElement;
  private readonly color: string;

  constructor(id: string) {
    const row = element(id);
    this.canvas = row.querySelector("canvas")!;
    this.ctx = this.canvas.getContext("2d")!;
    this.time = row.querySelector("b")!;
    this.status = row.querySelector("span")!;
    this.color = getComputedStyle(row).getPropertyValue("--pilot");
  }

  private clear() {
    const { ctx, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, canvas.width / 2, canvas.height / 2);
    ctx.clearRect(-canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
    ctx.strokeStyle = "#a5a59f";
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 7]);
    ctx.beginPath();
    ctx.roundRect(-PX / 2, -PX / 6, PX, PX / 3, 9);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private button(x: number, y: number, angle: number, label: string) {
    const { ctx } = this;
    ctx.translate(x, y);
    ctx.rotate(-angle);
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.roundRect(-PX / 2, -PX / 6, PX, PX / 3, 9);
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = "600 29px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, -1);
  }

  aim({ x, y, power }: Throw) {
    this.clear();
    const { ctx } = this;
    this.time.textContent = Math.round(power * 100) + "%";
    this.status.textContent = "Power";
    ctx.save();
    ctx.rotate(Math.atan2(-y, x));
    const distance = Math.hypot(x, y) * PX;
    ctx.strokeStyle = this.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(distance, 0);
    ctx.lineTo(0, 0);
    ctx.moveTo(18, -18);
    ctx.lineTo(0, 0);
    ctx.lineTo(18, 18);
    ctx.stroke();
    ctx.restore();
    this.button(x * PX, -y * PX, 0, "AI");
  }

  draw({ poses, finish }: Track, tick: number) {
    const end = Math.min(tick, finish || DEADLINE);
    const done = end === finish && finish > 0;
    const remaining = finish - end;
    const holding = remaining > 0 && remaining <= HZ;
    this.time.textContent = seconds(end);
    let status = "Flying";
    if (done) status = "Centered";
    else if (end === DEADLINE) status = "Time up";
    else if (holding) status = "Holding";
    if (this.status.textContent !== status) this.status.textContent = status;
    this.clear();
    const { ctx } = this;
    ctx.lineCap = "round";
    ctx.lineWidth = 5;
    ctx.strokeStyle = this.color;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(poses[0] * PX, -poses[1] * PX, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    for (let i = 0; i <= end * 3; i += 3) ctx.lineTo(poses[i] * PX, -poses[i + 1] * PX);
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (holding || done) {
      ctx.beginPath();
      ctx.arc(0, 0, 96, -Math.PI / 2, Math.PI * (1.5 - (2 * remaining) / HZ));
      ctx.stroke();
    }
    this.button(
      poses[3 * end] * PX,
      -poses[3 * end + 1] * PX,
      poses[3 * end + 2],
      done ? "✓" : "AI",
    );
  }
}
