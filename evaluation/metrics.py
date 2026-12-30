"""Paired, controller-independent statistics for native flight outcomes."""

import math
import statistics
from collections import defaultdict
from dataclasses import asdict, dataclass

HZ = 240
DEADLINE = 5 * HZ
MEASURES = (
    "drift_px",
    "overshoot_px",
    "chatter",
    "error_px",
    "angle_deg",
    "speed_px_s",
    "spin_deg_s",
)


@dataclass(frozen=True, slots=True)
class Outcome:
    success: bool
    settled: int | None
    invalid: bool
    longest_hold: int
    blocked_steps: int
    error_px: float
    speed_px_s: float
    angle_deg: float
    spin_deg_s: float
    drift_px: float
    overshoot_px: float
    chatter: float

    def __post_init__(self):
        completed = self.settled is not None
        if type(self.invalid) is not bool or self.success is not completed:
            raise ValueError("Inconsistent outcome flags")
        for count in (self.longest_hold, self.blocked_steps):
            if type(count) is not int or not 0 <= count <= DEADLINE:
                raise ValueError("Invalid interval count")
        if self.success != (self.longest_hold >= HZ and not self.invalid):
            raise ValueError("Inconsistent hold length")
        if completed and (
            type(self.settled) is not int or not HZ <= self.settled <= DEADLINE
        ):
            raise ValueError("Invalid completion time")
        for name in MEASURES:
            value = getattr(self, name)
            if type(value) not in (int, float) or not 0 <= value < math.inf:
                raise ValueError(f"Invalid measurement {name}")


@dataclass(frozen=True, slots=True)
class Case:
    version: int
    split: str | dict[str, int]
    family: str
    index: int
    seed: int
    size: list[float]
    start: dict
    gravity: float
    events: list[dict]

    def __post_init__(self):
        if self.version != 1 or not self.family.isidentifier():
            raise ValueError("Unsupported case")
        if type(self.index) is not int or self.index < 0 or type(self.seed) is not int:
            raise ValueError("Invalid case identity")


@dataclass(frozen=True, slots=True)
class Episode:
    case: Case
    outcome: Outcome

    @classmethod
    def from_record(cls, record: dict) -> "Episode":
        return cls(Case(**record["case"]), Outcome(**record["outcome"]))


def wilson(wins: int, total: int) -> list[float]:
    z = 1.959964
    center = wins + z * z / 2
    spread = z * math.sqrt(wins * (total - wins) / total + z * z / 4)
    return [100 * (center + sign * spread) / (total + z * z) for sign in (-1, 1)]


@dataclass(frozen=True, slots=True)
class Summary:
    """One controller and family, in the field order of the v1 summary."""

    n: int
    wins: int
    ci: list[float]
    invalid: int
    timeouts: int
    timeout_rate: float
    median: float | None
    p95: float | None
    means: dict[str, float]


def summarize(outcomes: list[Outcome]) -> dict:
    """Only completion times are conditional on a hold."""
    held = sorted(row.settled / HZ for row in outcomes if row.settled is not None)
    total, wins = len(outcomes), len(held)
    invalid = sum(row.invalid for row in outcomes)
    timeouts = total - wins - invalid
    summary = Summary(
        n=total,
        wins=wins,
        ci=wilson(wins, total),
        invalid=invalid,
        timeouts=timeouts,
        timeout_rate=timeouts / total,
        median=statistics.median(held) if held else None,
        p95=held[math.ceil(wins * 0.95) - 1] if held else None,
        means={
            name: statistics.mean(getattr(row, name) for row in outcomes)
            for name in MEASURES
        },
    )
    return asdict(summary)


def _paired_summary(pairs: list[tuple[Outcome, Outcome]]) -> dict:
    return {
        "gains": sum(new.success and not old.success for new, old in pairs),
        "regressions": sum(old.success and not new.success for new, old in pairs),
        "candidate": summarize([new for new, _ in pairs]),
        "incumbent": summarize([old for _, old in pairs]),
    }


def compare(candidate: list[Episode], incumbent: list[Episode]) -> dict:
    if not candidate or len(candidate) != len(incumbent):
        raise ValueError("Missing cases")
    families = defaultdict(list)
    for new, old in zip(candidate, incumbent, strict=True):
        if new.case != old.case:
            raise ValueError("Mismatched cases")
        families[new.case.family].append((new.outcome, old.outcome))
    return {family: _paired_summary(pairs) for family, pairs in families.items()}
