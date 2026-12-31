"""Fly a controller through a suite and retain every trial and failure tape."""

import gzip
import hashlib
import json
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory, TemporaryFile
from typing import BinaryIO, TextIO

from .episode import Episode
from .metrics import PairedSummary, compare

BENCH = Path("target/release/bench")
IDLE_LIMIT_PX = 0.1


@dataclass(frozen=True)
class Suite:
    name: str
    seed: bytes = b""
    manifest_sha256: str | None = None

    def check_roster(self, episodes: list[Episode]) -> None:
        raw = subprocess.check_output([BENCH, "--groups", self.name], input=self.seed)
        expected = [(family, index) for family, count in json.loads(raw) for index in range(count)]
        actual = [(episode.case.family, episode.case.index) for episode in episodes]
        seeds = {episode.case.seed for episode in episodes}
        if actual != expected or len(seeds) != len(expected):
            raise ValueError("Incomplete, duplicated or reordered trial roster")


@dataclass(frozen=True)
class Controller:
    name: str
    weights: bytes | None = None
    simulator: tuple[str | Path, ...] = (BENCH,)

    @classmethod
    def read(cls, name: str) -> "Controller":
        if name in {"off", "reference"}:
            return cls(name)
        return cls(name, Path(name).read_bytes())

    @property
    def digest(self) -> str | None:
        if self.weights is None:
            return None
        return hashlib.sha256(self.weights).hexdigest()

    def fly(self, suite: Suite, trace: BinaryIO) -> float:
        """Write the trace of the whole suite and return the seconds it took."""
        with TemporaryDirectory() as directory:
            source: str | Path = self.name
            if self.weights is not None:
                # Fly the bytes that were hashed, not a file that may have changed.
                extension = ".mjs" if self.name.endswith((".js", ".mjs")) else ".bin"
                source = Path(directory) / ("pilot" + extension)
                source.write_bytes(self.weights)
            start = time.perf_counter()
            subprocess.run(
                [*self.simulator, source, suite.name], input=suite.seed, stdout=trace, check=True
            )
            return time.perf_counter() - start


@dataclass(frozen=True)
class Run:
    controller: Controller
    episodes: list[Episode]
    compute_s: float
    peak_idle_px: float | None
    trace_sha256: str

    @property
    def idle_pass(self) -> bool:
        return self.peak_idle_px is not None and self.peak_idle_px <= IDLE_LIMIT_PX

    @property
    def wins(self) -> int:
        return sum(episode.outcome.success for episode in self.episodes)

    def against(self, incumbent: "Run") -> "Comparison":
        families = compare(self.episodes, incumbent.episodes)
        return Comparison(incumbent, self, families)

    def to_json(self) -> dict:
        record = {
            "controller": self.controller.name,
            "compute_s": self.compute_s,
            "peak_idle_px": self.peak_idle_px,
            "idle_pass": self.idle_pass,
            "trace_sha256": self.trace_sha256,
        }
        if self.controller.weights is not None:
            record["model_sha256"] = self.controller.digest
        return record


@dataclass(frozen=True)
class Comparison:
    incumbent: Run
    candidate: Run
    families: dict[str, PairedSummary]


def record_run(controller: Controller, suite: Suite, folder: Path) -> Run:
    folder.mkdir(parents=True)
    with TemporaryFile() as trace, (folder / "episodes.jsonl").open("w") as log:
        compute_s = controller.fly(suite, trace)
        trace.seek(0)
        trace_sha256 = hashlib.file_digest(trace, "sha256").hexdigest()
        trace.seek(0)
        peak_idle_px = json.loads(trace.readline())
        episodes = [save_episode(flight, folder, log) for flight in trace]
    suite.check_roster(episodes)
    return Run(controller, episodes, compute_s, peak_idle_px, trace_sha256)


def save_episode(
    line: bytes, folder: Path, log: TextIO, keys: tuple[str, ...] = ("case", "hz", "outcome")
) -> Episode:
    flight = json.loads(line)
    episode = Episode.from_record(flight)
    if not episode.outcome.success:
        case = episode.case
        tape = folder / f"{case.family}-{case.index:03}.json.gz"
        tape.write_bytes(gzip.compress(line, 3, mtime=0))
    print(json.dumps({key: flight[key] for key in keys}), file=log)
    return episode
