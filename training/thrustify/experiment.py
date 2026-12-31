"""The command line and the append-only log of a training run."""

import argparse
import json
import math
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import torch

from evaluation.toolchain import revision


@dataclass(frozen=True)
class TrainingConfig:
    out: str
    seed: int
    updates: int


def training_parser(seed: int, updates: int) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--seed", type=int, default=seed)
    parser.add_argument("--updates", type=positive_int, default=updates)
    return parser


def positive_int(text: str) -> int:
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("expected a positive integer")
    return value


def positive_float(text: str) -> float:
    value = float(text)
    if not 0 < value < math.inf:
        raise argparse.ArgumentTypeError("expected a positive finite number")
    return value


class RunLog:
    def __init__(self, folder: str | Path, config: Any):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True)
        self.start = time.perf_counter()
        self.write(
            config=asdict(config), torch=torch.__version__, device="cpu", revision=revision()
        )

    def write(self, **fields: Any) -> None:
        row = json.dumps({"seconds": time.perf_counter() - self.start, **fields})
        with (self.folder / "log.jsonl").open("a") as log:
            print(row, file=log)
        print(row, flush=True)


def read_log(folder: Path) -> list[dict]:
    lines = (folder / "log.jsonl").read_text().splitlines()
    return [json.loads(line) for line in lines]
