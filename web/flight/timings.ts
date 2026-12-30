import { model } from "./engine";

type Frame = [time: number, work: number, poseAge: number, tick: number];
type Input = [time: number, tick: number, displayTime: number];

export class Timings {
  private poseTime = 0;
  private frames: Frame[] = [];
  private inputs: Input[] = [];
  readonly pending: [time: number, tick: number][] = [];

  capture() {
    return { frames: this.frames, inputs: this.inputs, model };
  }

  reset() {
    this.inputs.length = this.frames.length = this.pending.length = 0;
  }

  rendered(steps: number, poseTime: number) {
    this.poseTime = poseTime;
    const display = performance.now();
    if (steps) {
      for (const [timestamp, at] of this.pending) {
        if (this.inputs.length >= 10000) break;
        this.inputs.push([timestamp, at, display]);
      }
      this.pending.length = 0;
    }
  }

  record(time: number, start: number, tick: number) {
    if (this.frames.length >= 12000) return;
    const now = performance.now();
    this.frames.push([time, now - start, Math.max(0, now - this.poseTime), tick]);
  }
}
