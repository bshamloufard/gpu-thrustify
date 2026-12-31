from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from itertools import product
from pathlib import Path
from typing import Self

from cases import BROWSERS, BUTTON_COUNTS, OPERATIONS, WEB_BACKENDS, WORKLOADS, Workload
from records import Record, page_files, read_lines

from .distribution import Distribution
from .tables import Row


@dataclass(frozen=True)
class ComputeSample(Record):
    backend: str
    buttons: int
    kind: int
    serial: bool
    iterations: int
    us: float

    @property
    def case(self) -> tuple[str, Workload, int, bool]:
        return self.backend, WORKLOADS[self.kind], self.buttons, self.serial

    @property
    def us_per_operation(self) -> float:
        return self.us / (1 if WORKLOADS[self.kind].is_trial else self.iterations)


@dataclass(frozen=True)
class ComputeRound(Record):
    type = "compute"
    rep: int
    samples: list[ComputeSample]

    @classmethod
    def parse(cls, raw: dict) -> Self:
        samples = [ComputeSample.parse(sample) for sample in raw["samples"]]
        return cls(raw["rep"], samples)


@dataclass(frozen=True)
class Overheads(Record):
    type = "overheads"
    rows: list[dict[str, float]]


@dataclass(frozen=True)
class ComputeRow(Row):
    stage: str
    browser: str
    backend: str
    op: str
    buttons: int
    serial: bool
    us: Distribution
    decisions_s: float
    physics_steps_s: float
    simulated_seconds_s: float
    trials_s: float | None


@dataclass(frozen=True)
class Comparison(Row):
    browser: str
    op: str
    serial: bool
    buttons: int
    web_winner: str
    all_winner: str
    medians_us: dict[str, float]


def compute_rows(folder: Path) -> list[ComputeRow]:
    rows = []
    for case, times_us in sorted(operation_times(folder).items()):
        stage, browser, backend, workload, buttons, serial = case
        us = Distribution.of_trials(times_us)
        operations_s = buttons * 1e6 / us.p50
        rows.append(
            ComputeRow(
                stage=stage,
                browser=browser,
                backend=backend,
                op=workload.name,
                buttons=buttons,
                serial=serial,
                us=us,
                decisions_s=operations_s * workload.decisions,
                physics_steps_s=operations_s * workload.physics_steps,
                simulated_seconds_s=operations_s * workload.simulated_seconds,
                trials_s=operations_s if workload.is_trial else None,
            )
        )
    return rows


def operation_times(folder: Path) -> dict[tuple, list[float]]:
    times_us = defaultdict(list)
    for sample in native_samples(folder):
        times_us["core", "native", *sample.case].append(sample.us_per_operation)
    for browser, mode, file in page_files(folder):
        stage = "core" if mode == "serial" else mode
        for compute_round in ComputeRound.read(file):
            if compute_round.rep < 0:
                continue
            for sample in compute_round.samples:
                times_us[stage, browser, *sample.case].append(sample.us_per_operation)
    return times_us


def native_samples(folder: Path) -> Iterator[ComputeSample]:
    for file, serial in [("native.jsonl", False), ("native-serial.jsonl", True)]:
        for raw in read_lines(folder / file):
            for us in raw["us"]:
                sample = raw | {"name": "native", "serial": serial, "us": us}
                yield ComputeSample.parse(sample)


def overheads_us(folder: Path) -> dict[str, dict[str, Distribution]]:
    distributions = {}
    for browser in BROWSERS:
        for overheads in Overheads.read(folder / f"{browser}-core.jsonl"):
            distributions[browser] = {
                name: Distribution.of_trials(row[name] * 1000 for row in overheads.rows)
                for name in overheads.rows[0]
            }
    return distributions


def compare_backends(rows: list[ComputeRow]) -> list[Comparison]:
    comparisons = []
    cases = product(BROWSERS, OPERATIONS, [False, True], BUTTON_COUNTS)
    for browser, operation, serial, buttons in cases:
        case = "core", operation.name, serial, buttons
        medians_us = {
            row.backend: row.us.p50
            for row in rows
            if (row.stage, row.op, row.serial, row.buttons) == case
            and row.browser in (browser, "native")
        }
        if not WEB_BACKENDS.keys() <= medians_us.keys():
            continue
        comparisons.append(
            Comparison(
                browser=browser,
                op=operation.name,
                serial=serial,
                buttons=buttons,
                web_winner=min(WEB_BACKENDS, key=medians_us.get),
                all_winner=min(medians_us, key=medians_us.get),
                medians_us={name: round(us, 5) for name, us in medians_us.items()},
            )
        )
    return comparisons
