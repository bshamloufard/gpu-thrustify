import math
import random
from collections.abc import Iterable
from dataclasses import dataclass, replace
from statistics import median
from typing import Self

from cases import SEED

RESAMPLES = 2000


@dataclass(frozen=True)
class Distribution:
    n: int | None = None
    p50: float | None = None
    p95: float | None = None
    p99: float | None = None
    ci95: list[float] | None = None

    @classmethod
    def of(cls, samples: Iterable[float]) -> Self:
        ordered = sorted(samples)
        if not ordered:
            return cls()
        return cls(
            n=len(ordered),
            p50=median(ordered),
            p95=quantile(ordered, 0.95),
            p99=quantile(ordered, 0.99),
        )

    @classmethod
    def of_trials(cls, samples: Iterable[float]) -> Self:
        """Add a confidence interval, which correlated frames of a trace do not allow."""
        ordered = sorted(samples)
        distribution = cls.of(ordered)
        if len(ordered) < 3:
            return distribution
        return replace(distribution, ci95=bootstrap_interval(ordered))

    def to_json(self) -> dict:
        return {name: value for name, value in vars(self).items() if value is not None}


def quantile(ordered: list[float], fraction: float) -> float:
    return ordered[max(0, math.ceil(fraction * len(ordered)) - 1)]


def bootstrap_interval(trials: list[float]) -> list[float]:
    rng = random.Random(SEED)
    medians = sorted(median(rng.choices(trials, k=len(trials))) for _ in range(RESAMPLES))
    return [quantile(medians, 0.025), quantile(medians, 0.975)]
