import json
from collections.abc import Iterator
from dataclasses import fields
from functools import cache
from itertools import product
from pathlib import Path
from typing import Self

from cases import BROWSERS

SUMMARIZED_MODES = [
    "core",
    "serial",
    "confirm",
    "tune",
    "frames",
    "ui",
    "power",
    "integration",
    "sustained",
]

FULL_NAMES = {
    "gaps": "gaps_ms",
    "gpuDifferences": "gpu_differences",
    "n": "buttons",
    "name": "backend",
    "rate": "hz",
    "stepUs": "step_us",
    "verifyMs": "verify_ms",
    "workerMs": "worker_ms",
}


class Record:
    type: str

    @classmethod
    def read(cls, file: Path) -> list[Self]:
        return [cls.parse(raw) for raw in read_lines(file) if raw["type"] == cls.type]

    @classmethod
    def parse(cls, raw: dict) -> Self:
        named = {FULL_NAMES.get(name, name): value for name, value in raw.items()}
        declared = named.keys() & {field.name for field in fields(cls)}
        return cls(**{name: named[name] for name in declared})


def append_record(file: Path, record: dict) -> None:
    with file.open("a") as lines:
        print(json.dumps(record, separators=(",", ":"), allow_nan=False), file=lines)


@cache
def read_lines(file: Path) -> list[dict]:
    if not file.exists():
        return []
    with file.open() as lines:
        return [json.loads(line) for line in lines]


def page_files(folder: Path) -> Iterator[tuple[str, str, Path]]:
    for browser, mode in product(BROWSERS, SUMMARIZED_MODES):
        file = folder / f"{browser}-{mode}.jsonl"
        if file.exists():
            yield browser, mode, file
