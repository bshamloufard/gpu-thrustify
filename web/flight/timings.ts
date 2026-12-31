import { MODEL } from "./weights";

const MAX_FRAMES = 12_000;
const MAX_INPUTS = 10_000;

type FrameTiming = [time: number, work: number, poseAge: number, tick: number];
type InputTiming = [time: number, tick: number, displayed: number];

export class Timings {
  private frames: FrameTiming[] = [];
  private inputs: InputTiming[] = [];
  private waiting: [time: number, tick: number][] = [];
  private poseTime = performance.now();

  get hasWaitingInput() {
    return this.waiting.length > 0;
  }

  toJSON() {
    return { frames: this.frames, inputs: this.inputs, model: MODEL };
  }

  reset() {
    this.frames = [];
    this.inputs = [];
    this.forgetInput();
  }

  forgetInput() {
    this.waiting = [];
  }

  addInput(time: number, tick: number) {
    this.waiting.push([time, tick]);
  }

  markDrawn(poseTime: number, moved: boolean) {
    this.poseTime = poseTime;
    if (!moved) return;
    const now = performance.now();
    const room = MAX_INPUTS - this.inputs.length;
    for (const [time, tick] of this.waiting.slice(0, room)) this.inputs.push([time, tick, now]);
    this.forgetInput();
  }

  addFrame(time: number, started: number, tick: number) {
    if (this.frames.length >= MAX_FRAMES) return;
    const now = performance.now();
    this.frames.push([time, now - started, Math.max(0, now - this.poseTime), tick]);
  }
}
