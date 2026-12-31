"""One scored flight, as the simulator writes it."""

import math
from dataclasses import dataclass, fields

PHYSICS_HZ = 240
HOLD_TICKS = PHYSICS_HZ
DEADLINE_TICKS = 5 * PHYSICS_HZ


@dataclass(frozen=True)
class Measurements:
    drift_px: float
    overshoot_px: float
    chatter: float
    error_px: float
    angle_deg: float
    speed_px_s: float
    spin_deg_s: float

    def __post_init__(self):
        for field in fields(Measurements):
            value = getattr(self, field.name)
            if type(value) not in (int, float) or not 0 <= value < math.inf:
                raise ValueError(f"Invalid measurement {field.name}")


@dataclass(frozen=True)
class Outcome(Measurements):
    success: bool
    settled: int | None
    invalid: bool
    longest_hold: int
    blocked_steps: int

    def __post_init__(self):
        completed = self.settled is not None
        if type(self.invalid) is not bool or self.success is not completed:
            raise ValueError("Inconsistent outcome flags")
        if not is_tick(self.longest_hold) or not is_tick(self.blocked_steps):
            raise ValueError("Invalid interval count")
        if self.success != (self.longest_hold >= HOLD_TICKS and not self.invalid):
            raise ValueError("Inconsistent hold length")
        if completed and not is_tick(self.settled, earliest=HOLD_TICKS):
            raise ValueError("Invalid completion time")
        super().__post_init__()


def is_tick(value: object, earliest: int = 0) -> bool:
    return type(value) is int and earliest <= value <= DEADLINE_TICKS


@dataclass(frozen=True)
class Case:
    """The conditions of a flight. Paired flights must agree in every field."""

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


@dataclass(frozen=True)
class Episode:
    case: Case
    outcome: Outcome

    @classmethod
    def from_record(cls, record: dict) -> "Episode":
        return cls(Case(**record["case"]), Outcome(**record["outcome"]))
