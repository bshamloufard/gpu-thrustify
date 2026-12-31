from dataclasses import dataclass
from itertools import product
from pathlib import Path
from typing import Self

from cases import BROWSERS
from records import Record

from .distribution import Distribution
from .frames import AnimationTrace, Clock, Pacing
from .tables import Row


@dataclass(frozen=True)
class SiteTrial(Record):
    type = "site"
    label: str
    backend: str
    rep: int
    step_us: float
    verify_ms: float
    verdicts: list[int]


@dataclass(frozen=True)
class AppTrace(AnimationTrace):
    type = "ui"
    input_to_dom_ms: list[float]
    worker_ms: float

    @classmethod
    def parse(cls, raw: dict) -> Self:
        frames, inputs = raw["trace"]["frames"], raw["trace"]["inputs"]
        series = {
            "callback_times_ms": [time for time, *_ in frames],
            "work_ms": [work for _, work, *_ in frames],
            "input_to_dom_ms": [shown - pressed for pressed, _, shown in inputs],
        }
        return super().parse(raw | series)


@dataclass(frozen=True)
class AppRow(Row):
    browser: str
    backend: str
    hz: int
    step4_us: Distribution
    verify_ms: Distribution
    worker_ms: Distribution
    fps: Distribution
    gap_ms: Distribution
    work_ms: Distribution
    input_to_dom_ms: Distribution
    missed: int
    missed_fraction: float
    verdict_counts: list[int]


def app_rows(folder: Path) -> list[AppRow]:
    rows = []
    for browser, build in product(BROWSERS, ["live", "opt"]):
        file = folder / f"{browser}-ui.jsonl"
        trials = [
            trial for trial in SiteTrial.read(file) if trial.backend == build and trial.rep >= 0
        ]
        traces = [trace for trace in AppTrace.read(file) if trace.backend == build]
        if trials:
            hz = Clock.read(file)[0].hz
            rows.append(app_row(browser, build, hz, trials, traces))
    return rows


def app_row(
    browser: str, build: str, hz: int, trials: list[SiteTrial], traces: list[AppTrace]
) -> AppRow:
    return AppRow(
        browser=browser,
        backend=build,
        hz=hz,
        step4_us=Distribution.of_trials(trial.step_us for trial in trials),
        verify_ms=Distribution.of_trials(trial.verify_ms for trial in trials),
        worker_ms=Distribution.of_trials(trace.worker_ms for trace in traces),
        **vars(Pacing.of(traces, hz)),
        input_to_dom_ms=Distribution.of(ms for trace in traces for ms in trace.input_to_dom_ms),
        verdict_counts=[trials[0].verdicts.count(verdict) for verdict in range(4)],
    )
