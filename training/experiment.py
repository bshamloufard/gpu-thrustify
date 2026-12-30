"""CLI constraints and append-only logs shared by local training runs."""

import argparse
import json
import math
import subprocess
import time
from pathlib import Path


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


def training_parser(seed: int, updates: int) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--seed", type=int, default=seed)
    parser.add_argument("--updates", type=positive_int, default=updates)
    return parser


def revision() -> str:
    if not Path(".git").exists():
        return "source-archive"
    return subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()


def read_log(folder: Path) -> list[dict]:
    return [
        json.loads(line) for line in (folder / "log.jsonl").read_text().splitlines()
    ]


class Record:
    def __init__(self, path: str | Path, config: argparse.Namespace):
        import torch

        self.path = Path(path)
        self.path.mkdir(parents=True)
        self.start = time.perf_counter()
        self.write(
            config=vars(config),
            torch=torch.__version__,
            device="cpu",
            revision=revision(),
        )

    def write(self, **fields):
        row = json.dumps({"seconds": time.perf_counter() - self.start, **fields})
        with (self.path / "log.jsonl").open("a") as f:
            print(row, file=f)
        print(row, flush=True)
