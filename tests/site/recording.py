"""A saved flight, as web/flight/recording.ts writes it."""

import json
from dataclasses import dataclass
from enum import IntEnum
from typing import NamedTuple


class Kind(IntEnum):
    TOGGLE_POWER = 0
    GRAB = 4
    RELEASE = 5
    RESIZE = 6
    THROW = 8
    SHOT = 9
    FLING = 10


class Event(NamedTuple):
    tick: int
    kind: int
    x: float
    y: float
    vx: float
    vy: float


@dataclass(frozen=True)
class Recording:
    text: str
    model: str
    width: int
    height: int
    events: list[Event]

    @classmethod
    def parse(cls, text: str):
        data = json.loads(text)
        events = [Event(*event) for event in data["events"]]
        return cls(text, data["model"], data["w"], data["h"], events)
