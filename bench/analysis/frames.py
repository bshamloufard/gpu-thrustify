import math
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path
from statistics import mean, median
from typing import Self

from cases import BROWSERS
from records import Record, page_files

from .distribution import Distribution
from .tables import Row


@dataclass(frozen=True)
class Clock(Record):
    type = "clock"
    gaps_ms: list[float]

    @property
    def hz(self) -> int:
        return 120 if median(self.gaps_ms) < 10 else 60


@dataclass(frozen=True)
class AnimationTrace(Record):
    backend: str
    callback_times_ms: list[float]
    work_ms: list[float]

    @property
    def gaps_ms(self) -> list[float]:
        return [end - start for start, end in pairwise(self.callback_times_ms)]

    @property
    def fps(self) -> float:
        return 1000 / mean(self.gaps_ms)


@dataclass(frozen=True)
class CrowdTrace(AnimationTrace):
    type = "frames"
    visible: bool
    buttons: int
    hz: int
    gpu_complete_ms: list[float]

    @classmethod
    def parse(cls, raw: dict) -> Self:
        frames = raw["samples"]
        series = {
            "callback_times_ms": [frame["ts"] for frame in frames],
            "work_ms": [frame["work"] for frame in frames],
            "gpu_complete_ms": [frame["complete"] for frame in frames if "complete" in frame],
        }
        return super().parse(raw | series)


@dataclass(frozen=True)
class Pacing:
    fps: Distribution
    gap_ms: Distribution
    work_ms: Distribution
    missed: int
    missed_fraction: float

    @classmethod
    def of(cls, traces: Sequence[AnimationTrace], hz: int) -> Self:
        gaps_ms = [gap for trace in traces for gap in trace.gaps_ms]
        missed = sum(missed_refreshes(gap, hz) for gap in gaps_ms)
        return cls(
            fps=Distribution.of_trials(trace.fps for trace in traces),
            gap_ms=Distribution.of(gaps_ms),
            work_ms=Distribution.of(ms for trace in traces for ms in trace.work_ms),
            missed=missed,
            missed_fraction=missed / max(1, len(gaps_ms) + missed),
        )


def missed_refreshes(gap_ms: float, hz: int) -> int:
    return max(0, math.floor(hz * gap_ms / 1000 + 0.5) - 1)


@dataclass(frozen=True)
class FrameRow(Row):
    browser: str
    backend: str
    buttons: int
    hz: int
    traces: int
    fps: Distribution
    gap_ms: Distribution
    work_ms: Distribution
    gpu_complete_ms: Distribution
    missed: int
    missed_fraction: float
    smooth: bool


def frame_rows(folder: Path, mode: str) -> list[FrameRow]:
    groups = defaultdict(list)
    for browser in BROWSERS:
        for trace in CrowdTrace.read(folder / f"{browser}-{mode}.jsonl"):
            groups[browser, trace.backend, trace.buttons, trace.hz].append(trace)
    return [frame_row(*case, traces) for case, traces in sorted(groups.items())]


def frame_row(
    browser: str, backend: str, buttons: int, hz: int, traces: list[CrowdTrace]
) -> FrameRow:
    pacing = Pacing.of(traces, hz)
    return FrameRow(
        browser=browser,
        backend=backend,
        buttons=buttons,
        hz=hz,
        traces=len(traces),
        **vars(pacing),
        gpu_complete_ms=Distribution.of(ms for trace in traces for ms in trace.gpu_complete_ms),
        smooth=all(trace.visible for trace in traces)
        and pacing.missed_fraction <= 0.01
        and min(trace.fps for trace in traces) >= 0.97 * hz
        and pacing.gap_ms.p95 <= 1250 / hz,
    )


def clock_rows(folder: Path) -> list[dict]:
    return [
        {"browser": browser, "mode": mode, "gap_ms": Distribution.of(clock.gaps_ms)}
        for browser, mode, file in page_files(folder)
        for clock in Clock.read(file)
    ]
