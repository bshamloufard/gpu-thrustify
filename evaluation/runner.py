"""Run the native verifier and retain every trial and failure tape."""

import gzip
import hashlib
import json
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory, TemporaryFile
from typing import BinaryIO, TextIO

from .metrics import Episode

BENCH = Path("target/release/bench")
IDLE_LIMIT_PX = 0.1


@dataclass(frozen=True)
class Controller:
    name: str
    weights: bytes | None = None
    program: tuple[str | Path, ...] = (BENCH,)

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

    def run(self, suite: "Suite", output: BinaryIO | None) -> float:
        # The controller reads the exact bytes checked against the manifest.
        with TemporaryDirectory() as directory:
            source: str | Path = self.name
            if self.weights is not None:
                extension = ".mjs" if self.name.endswith((".js", ".mjs")) else ".bin"
                source = Path(directory) / ("pilot" + extension)
                source.write_bytes(self.weights)
            start = time.perf_counter()
            subprocess.run(
                [*self.program, source, suite.name],
                input=suite.seed,
                stdout=output,
                check=True,
            )
            return time.perf_counter() - start


def validate_seal(
    manifest: object, revision: str, candidate_hash: str, incumbent_hash: str
) -> bytes:
    if (
        not isinstance(manifest, dict)
        or manifest.get("revision") != revision
        or manifest.get("candidate_sha256") != candidate_hash
        or manifest.get("incumbent_sha256") != incumbent_hash
    ):
        raise ValueError(
            "Sealed comparison does not match the revision and model hashes"
        )
    seed = manifest.get("seed")
    if type(seed) is not int or not 0 < seed < 2**64:
        raise ValueError("Missing or invalid final seed")
    return str(seed).encode()


@dataclass(frozen=True)
class Suite:
    name: str
    seed: bytes = b""

    def check_roster(self, episodes: list[Episode]) -> None:
        raw = subprocess.check_output([BENCH, "--groups", self.name], input=self.seed)
        expected = [(family, i) for family, n in json.loads(raw) for i in range(n)]
        actual = [(row.case.family, row.case.index) for row in episodes]
        seeds = {row.case.seed for row in episodes}
        if actual != expected or len(seeds) != len(expected):
            raise ValueError("Incomplete, duplicated or reordered trial roster")


def save_episode(
    line: bytes,
    folder: Path,
    output: TextIO,
    fields: tuple[str, ...] = ("case", "hz", "outcome"),
) -> Episode:
    """Keep failures byte for byte, including the full native command tape."""
    flight = json.loads(line)
    episode = Episode.from_record(flight)
    if not episode.outcome.success:
        case = episode.case
        name = f"{case.family}-{case.index:03}.json.gz"
        (folder / name).write_bytes(gzip.compress(line, 3, mtime=0))
    print(json.dumps({key: flight[key] for key in fields}), file=output)
    return episode


def execute(
    controller: Controller, suite: Suite, folder: Path
) -> tuple[list[Episode], dict]:
    folder.mkdir(parents=True)
    episodes = []
    trace = hashlib.sha256()
    # Spool one controller at a time. Timing excludes reporting and compression.
    with TemporaryFile() as raw, (folder / "episodes.jsonl").open("w") as output:
        compute = controller.run(suite, raw)
        raw.seek(0)
        idle = raw.readline()
        trace.update(idle)
        for line in raw:
            trace.update(line)
            episodes.append(save_episode(line, folder, output))
    suite.check_roster(episodes)
    peak = json.loads(idle)
    meta = {
        "controller": controller.name,
        "compute_s": compute,
        "peak_idle_px": peak,
        "idle_pass": peak is not None and peak <= IDLE_LIMIT_PX,
        "trace_sha256": trace.hexdigest(),
    }
    if controller.weights is not None:
        meta["model_sha256"] = controller.digest
    return episodes, meta
