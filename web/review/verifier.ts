import { encode, Kind } from "../flight/actions";
import { Engine } from "../flight/engine";
import { TILE_COUNT, brokenJetsAt } from "../flight/failure-grid";
import { Recording } from "../flight/recording";
import { poseAt, Tape } from "../flight/tape";
import { DEADLINE_TICKS } from "../flight/units";
import { type Reply, type Request, TICKS_PER_POSE, type Trial } from "./protocol";

const loadingEngine = Engine.load();

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if ("recording" in data) {
      verify(await loadingEngine, data.recording);
    } else {
      const trial = flyTrial(await loadingEngine, data.brokenJets);
      reply({ type: "trial", trial }, trial.states);
    }
  } catch (error) {
    reply({ type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};

function reply(message: Reply, ...transfer: Float32Array<ArrayBuffer>[]) {
  self.postMessage(message, { transfer: transfer.map(({ buffer }) => buffer) });
}

function verify(engine: Engine, recording: string) {
  const { size, load, brokenJets } = Recording.parse(recording).replay(engine);
  const trial = flyTrial(engine, brokenJets);
  reply({ type: "opened", size, load, trial }, trial.states);
  for (let index = 0; index < TILE_COUNT; index++) {
    const { verdict, poses } = engine.tryBrokenJets(brokenJetsAt(index));
    const shown = thinOut(poses);
    reply({ type: "outcome", index, verdict, poses: shown }, shown);
  }
  reply({ type: "done" });
}

/** The verdict only comes with poses, so fly it again to record thrust and memory as well. */
function flyTrial(engine: Engine, brokenJets: number): Trial {
  const { verdict, poses, rescue } = engine.tryBrokenJets(brokenJets);
  const tape = Tape.ofTicks(DEADLINE_TICKS);
  engine.returnToRelease();
  engine.apply(encode({ kind: Kind.BreakJets, brokenJets }));
  for (let tick = 0; tick <= DEADLINE_TICKS; tick++) {
    if (tick) engine.step(1);
    const state = engine.read();
    const { x, y } = poseAt(poses, tick);
    if (state.x !== x || state.y !== y) throw new Error("Replay differs from the verified trial");
    tape.record(tick, state);
  }
  return { brokenJets, verdict, states: tape.values, rescue };
}

function thinOut(poses: Float32Array) {
  return poses.filter((_, i) => i % (3 * TICKS_PER_POSE) < 3);
}
