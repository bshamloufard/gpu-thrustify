import type { Load } from "../flight/actions";
import { Verdict } from "../flight/engine";
import { DEADLINE_TICKS } from "../flight/units";
import type { Size } from "../geometry";

export const TICKS_PER_POSE = 4;
export const POSES = DEADLINE_TICKS / TICKS_PER_POSE + 1;

export const verdictNames: Record<Verdict, string> = {
  [Verdict.Missed]: "Missed",
  [Verdict.Recovered]: "Recovered",
  [Verdict.Possible]: "Missed, but possible",
  [Verdict.Impossible]: "Impossible",
};

export type Trial = {
  brokenJets: number;
  verdict: Verdict;
  states: Float32Array<ArrayBuffer>;
  rescue?: Float32Array<ArrayBuffer>;
};

export type Request = { recording: string } | { brokenJets: number };

export type Reply =
  | { type: "opened"; size: Size; load: Load; trial: Trial }
  | { type: "trial"; trial: Trial }
  | { type: "outcome"; index: number; verdict: Verdict; poses: Float32Array<ArrayBuffer> }
  | { type: "done" }
  | { type: "failed"; message: string };
