import { smooth } from "../animation";
import { type Context, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { snapToPixel } from "../drawing/pixels";
import { Verdict } from "../flight/engine";
import { jets } from "../flight/jets";
import { poseAt } from "../flight/tape";
import type { Point } from "../geometry";
import { POSES, TICKS_PER_POSE, verdictNames } from "./protocol";

const GROW_SECONDS = 0.2;

type Frame = Point & {
  buttonWidth: number;
  pxPerButtonWidth: number;
  reveal: number;
  tick: number;
  seconds: number;
};

export class Thumbnail {
  readonly node = document.createElement("button");
  verdict?: Verdict;
  private poses: Float32Array = new Float32Array();
  private grown = 0;

  constructor(readonly brokenJets: number) {
    this.node.dataset.mask = String(brokenJets);
    this.mark(false);
  }

  clear() {
    this.verdict = undefined;
    delete this.node.dataset.result;
  }

  setOutcome(verdict: Verdict, poses: Float32Array) {
    this.verdict = verdict;
    this.poses = poses;
    this.grown = 0;
    this.node.dataset.result = String(verdict);
    const label = `${describeBrokenJets(this.brokenJets)}. ${verdictNames[verdict]}.`;
    this.node.setAttribute("aria-label", label);
  }

  mark(isCurrent: boolean) {
    this.node.tabIndex = isCurrent ? 0 : -1;
    if (isCurrent) this.node.setAttribute("aria-current", "true");
    else this.node.removeAttribute("aria-current");
  }

  draw(ctx: Context, frame: Frame) {
    const { x, y, buttonWidth: width, pxPerButtonWidth, reveal, tick, seconds } = frame;
    const { verdict } = this;
    ctx.fillStyle = palette.ink;
    if (verdict === undefined) return drawSquare(ctx, x, y, 1.5 * reveal);
    this.grown = Math.min(1, this.grown + seconds / GROW_SECONDS);
    const index = Math.min(POSES - 1, Math.floor(tick / TICKS_PER_POSE));
    const pose = poseAt(this.poses, index);
    const size = smooth(this.grown) * reveal;
    ctx.save();
    ctx.translate(
      snapToPixel(x + pose.x * pxPerButtonWidth),
      snapToPixel(y - pose.y * pxPerButtonWidth),
    );
    if (Math.abs(pose.angle) > 0.02) ctx.rotate(-pose.angle);
    ctx.scale(size, size);
    if (verdict === Verdict.Recovered) {
      ctx.fillRect(-width / 2, -width / 6, width, width / 3);
    } else {
      ctx.strokeStyle = verdict === Verdict.Possible ? palette.heat : palette.ink;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5 - width / 2, 0.5 - width / 6, width - 1, width / 3 - 1);
    }
    ctx.restore();
  }
}

function describeBrokenJets(brokenJets: number) {
  const numbers = jets.flatMap((_, jet) => (brokenJets & (1 << jet) ? [jet + 1] : []));
  if (!numbers.length) return "All jets work";
  return `${numbers.length === 1 ? "Jet" : "Jets"} ${numbers.join(", ")} cut`;
}
