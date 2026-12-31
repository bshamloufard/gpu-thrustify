import { reducedMotion } from "../animation";
import { type Context, drawHullOutline, drawSquare } from "../drawing/marks";
import { palette } from "../drawing/palette";
import { assetUrl } from "../flight/assets";
import { Verdict } from "../flight/engine";
import { TILE_COUNT } from "../flight/failure-grid";
import { Playback } from "../flight/playback";
import type { Recording } from "../flight/recording";
import { CraftState } from "../flight/state";
import { poseAt, Tape } from "../flight/tape";
import { DEADLINE_TICKS, TICKS_PER_SECOND, toPixels } from "../flight/units";
import type { Point } from "../geometry";
import { Mode } from "../mode";
import { caption } from "../panel/caption";
import { OutcomeGrid } from "./outcome-grid";
import { type Reply, type Request, type Trial, verdictNames } from "./protocol";
import { Timeline } from "./timeline";

const TICKS_PER_MARK = 12;

export class Review extends Mode {
  readonly flight = new Playback();
  readonly outcomes = new OutcomeGrid((brokenJets) => this.choose(brokenJets));
  recording!: Recording;
  private readonly timeline = new Timeline(this.app.stage, (tick) => {
    this.pause(true);
    this.seek(tick);
  });
  private verifier?: Worker;
  private trial?: Trial;
  private tick = 0;

  open(recording: Recording) {
    const { flight, outcomes } = this;
    this.stopVerifier();
    this.recording = recording;
    this.trial = flight.run = undefined;
    this.tick = 0;
    this.paused = false;
    flight.size = recording.size;
    flight.state = new CraftState(Float32Array.from(recording.observed ?? flight.state.values));
    outcomes.clear();
    outcomes.busy = true;
    this.app.show("review");
    this.startVerifier();
  }

  enter() {
    this.app.stage.clear();
    this.app.craft.glide();
  }

  leave() {
    this.stopVerifier();
    caption.setRestingText();
    this.outcomes.pointedBrokenJets = undefined;
    this.timeline.hidden = true;
  }

  override togglePause() {
    if (this.paused && this.tick === DEADLINE_TICKS) this.seek(0);
    super.togglePause();
  }

  override toggleJet(jet: number) {
    this.choose(this.flight.state.brokenJets ^ (1 << jet));
  }

  animate(seconds: number) {
    const step = this.paused || this.tick === DEADLINE_TICKS ? 0 : seconds;
    if (step) this.advance(step);
    this.showTick();
    this.drawStage(step);
    return true;
  }

  private choose(brokenJets: number) {
    this.outcomes.mark(brokenJets);
    this.ask({ brokenJets });
  }

  private advance(seconds: number) {
    const time = this.tick / TICKS_PER_SECOND + seconds;
    this.seek(Math.min(DEADLINE_TICKS, Math.floor(time * TICKS_PER_SECOND)));
    if (this.tick === DEADLINE_TICKS) this.pause(true);
  }

  private seek(tick: number) {
    this.tick = tick;
    this.flight.seek(tick);
  }

  private startVerifier() {
    try {
      // Not a module. Chrome does not start those in a page that was opened from disk.
      const verifier = new Worker(assetUrl("verifier.js"));
      verifier.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (verifier === this.verifier) this.receive(data);
      };
      verifier.onerror = () => {
        if (verifier === this.verifier) this.fail("The verifier did not load");
      };
      this.verifier = verifier;
      this.ask({ recording: JSON.stringify(this.recording) });
    } catch {
      this.fail("The verifier did not load");
    }
  }

  private stopVerifier() {
    this.verifier?.terminate();
    this.verifier = undefined;
  }

  private ask(request: Request) {
    this.verifier?.postMessage(request);
  }

  private receive(reply: Reply) {
    const { flight, outcomes } = this;
    switch (reply.type) {
      case "opened":
        flight.size = outcomes.size = reply.size;
        flight.load = reply.load;
        this.play(reply.trial);
        break;
      case "trial":
        this.play(reply.trial);
        break;
      case "outcome":
        outcomes.setOutcome(reply.index, reply.verdict, reply.poses);
        caption.setRestingText(`${outcomes.checked} of ${TILE_COUNT}`);
        break;
      case "done":
        outcomes.busy = false;
        caption.setRestingText(`${outcomes.recovered} of ${TILE_COUNT} recovered`);
        if (this.tick < DEADLINE_TICKS) this.seek(0);
        break;
      case "failed":
        this.fail(reply.message);
    }
  }

  private fail(message: string) {
    this.stopVerifier();
    this.outcomes.busy = false;
    caption.setRestingText(message);
  }

  private play(trial: Trial) {
    const tape = new Tape(trial.states);
    if (trial.verdict !== Verdict.Recovered) tape.at(DEADLINE_TICKS).cutPower();
    this.trial = trial;
    this.flight.run = { tape, finishTick: findFinish(tape), lastTick: DEADLINE_TICKS };
    this.outcomes.mark(trial.brokenJets);
    this.app.craft.glide();
    this.seek(reducedMotion.matches ? DEADLINE_TICKS : 0);
    this.paused = reducedMotion.matches;
    this.app.update();
  }

  private showTick() {
    const { flight, trial, timeline, outcomes, tick } = this;
    timeline.hidden = !trial;
    timeline.tick = outcomes.tick = tick;
    const isOver = trial && tick >= (flight.run?.finishTick ?? DEADLINE_TICKS);
    this.app.craft.label = isOver ? describeEnding(trial.verdict) : "Turn off AI";
  }

  private drawStage(seconds: number) {
    const { flight, trial, timeline, tick } = this;
    const { stage, craft } = this.app;
    const { width, height } = stage.area;
    const middle = { x: width / 2, y: height / 2 };
    const holdProgress = flight.holdProgressAt(tick);
    const zoom = Math.min(1, width / flight.size.width, height / flight.size.height);
    stage.draw({
      actors: [{ craft, flight, middle, holdProgress }],
      seconds,
      zoom,
      drawOnFlight: (ctx) => {
        if (!trial) return;
        this.drawWalls(ctx, zoom);
        this.drawTrails(ctx, trial, tick);
      },
      drawOnStage: (ctx) => {
        if (trial) timeline.draw(ctx, tick);
      },
    });
  }

  private drawWalls(ctx: Context, zoom: number) {
    const { area } = this.app.stage;
    const { width, height } = this.flight.size;
    const fills = Math.abs(zoom - 1) <= 1e-3 && width >= area.width && height >= area.height;
    if (fills) return;
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1 / zoom;
    ctx.strokeRect(-width / 2, -height / 2, width, height);
  }

  private drawTrails(ctx: Context, { rescue }: Trial, tick: number) {
    const { tape } = this.flight.run!;
    drawTrail(ctx, palette.ink, tick, (at) => tape.at(at));
    if (!rescue) return;
    drawTrail(ctx, palette.heat, tick, (at) => poseAt(rescue, at));
    drawHullOutline(ctx, poseAt(rescue, tick), palette.heat);
  }
}

function drawTrail(ctx: Context, color: string, end: number, placeAt: (tick: number) => Point) {
  ctx.fillStyle = color;
  for (let tick = 0; tick < end; tick += TICKS_PER_MARK) {
    const { x, y } = toPixels(placeAt(tick));
    drawSquare(ctx, x, y, 3);
  }
}

function findFinish(tape: Tape) {
  for (let tick = 0; tick <= DEADLINE_TICKS; tick++) if (tape.at(tick).settled) return tick;
  return;
}

function describeEnding(verdict: Verdict) {
  return verdict === Verdict.Possible ? verdictNames[Verdict.Missed] : verdictNames[verdict];
}
