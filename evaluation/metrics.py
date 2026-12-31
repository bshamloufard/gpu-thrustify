"""Paired statistics over the flights of two controllers."""

import math
import statistics
from collections import defaultdict
from dataclasses import dataclass, fields

from .episode import PHYSICS_HZ, Episode, Measurements, Outcome


@dataclass(frozen=True)
class Summary:
    """One controller in one family, with the names and order of summary.json."""

    n: int
    wins: int
    ci: list[float]
    invalid: int
    timeouts: int
    timeout_rate: float
    median: float | None
    p95: float | None
    means: Measurements


@dataclass(frozen=True)
class PairedSummary:
    gains: int
    regressions: int
    candidate: Summary
    incumbent: Summary


def compare(candidate: list[Episode], incumbent: list[Episode]) -> dict[str, PairedSummary]:
    if not candidate or len(candidate) != len(incumbent):
        raise ValueError("Missing cases")
    families = defaultdict(list)
    for new, old in zip(candidate, incumbent, strict=True):
        if new.case != old.case:
            raise ValueError("Mismatched cases")
        families[new.case.family].append((new.outcome, old.outcome))
    return {family: summarize_pairs(pairs) for family, pairs in families.items()}


def summarize_pairs(pairs: list[tuple[Outcome, Outcome]]) -> PairedSummary:
    return PairedSummary(
        gains=sum(new.success and not old.success for new, old in pairs),
        regressions=sum(old.success and not new.success for new, old in pairs),
        candidate=summarize([new for new, _ in pairs]),
        incumbent=summarize([old for _, old in pairs]),
    )


def summarize(outcomes: list[Outcome]) -> Summary:
    """Times describe the held flights. Everything else counts every flight."""
    total = len(outcomes)
    held_seconds = sorted(
        outcome.settled / PHYSICS_HZ for outcome in outcomes if outcome.settled is not None
    )
    wins = len(held_seconds)
    invalid = sum(outcome.invalid for outcome in outcomes)
    timeouts = total - wins - invalid
    return Summary(
        n=total,
        wins=wins,
        ci=wilson_interval(wins, total),
        invalid=invalid,
        timeouts=timeouts,
        timeout_rate=timeouts / total,
        median=statistics.median(held_seconds) if wins else None,
        p95=held_seconds[math.ceil(wins * 0.95) - 1] if wins else None,
        means=mean_measurements(outcomes),
    )


def wilson_interval(wins: int, total: int) -> list[float]:
    z = 1.959964
    center = wins + z * z / 2
    spread = z * math.sqrt(wins * (total - wins) / total + z * z / 4)
    return [100 * (center + sign * spread) / (total + z * z) for sign in (-1, 1)]


def mean_measurements(outcomes: list[Outcome]) -> Measurements:
    means = {}
    for field in fields(Measurements):
        values = [getattr(outcome, field.name) for outcome in outcomes]
        means[field.name] = statistics.mean(values)
    return Measurements(**means)
