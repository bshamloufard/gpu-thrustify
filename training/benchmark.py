"""Run JavaScript and binary controllers in one WebAssembly simulator."""

import gzip
import hashlib
import json
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

from experiment import revision

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from evaluation.metrics import Episode, compare, summarize
from evaluation.report import report
from evaluation.runner import Controller, Suite, execute, save_episode

HOST = Path(__file__).with_name("tiny-host.mjs")
TARGET = "wasm32-unknown-unknown"
BUILD = ("cargo", "build", "--release", "--locked")
PUBLIC_SUITES = ("dev", "validation", "stress", "factorial")


def compile_bridge(folder: Path) -> Path:
    subprocess.run([*BUILD, "--example", "tiny", "--target", TARGET], check=True)
    module = Path("target") / TARGET / "release/examples/tiny.wasm"
    return shutil.copyfile(module, folder / "measure.wasm")


@dataclass
class Measurement:
    episodes: list[Episode]
    metadata: dict

    @property
    def wins(self):
        return sum(row.outcome.success for row in self.episodes)

    def against(self, baseline: "Measurement") -> dict:
        return compare(self.episodes, baseline.episodes)

    def write_comparison(
        self, baseline: "Measurement", path: Path, split: str, revision: str
    ) -> dict:
        families = self.against(baseline)
        text = report(
            {
                "split": split,
                "revision": revision,
                "candidate": self.metadata,
                "incumbent": baseline.metadata,
                "families": families,
            }
        )
        path.write_text(text)
        return families


class Benchmark:
    def __init__(self, folder: Path, split="dev"):
        if split not in PUBLIC_SUITES:
            raise ValueError("Expected a public suite")
        folder.mkdir(parents=True)
        self.suite = Suite(split)
        subprocess.run([*BUILD, "--bin", "bench"], check=True)
        self.program = ("node", HOST, compile_bridge(folder))

    def score(self, folder: Path, name: str, payload: bytes) -> Measurement:
        pilot = Controller(name, payload, self.program)
        return Measurement(*execute(pilot, self.suite, folder))

    def verify(self, failures):
        subprocess.run([*self.program, "--verify", *sorted(failures)], check=True)


def save_episodes(folder: Path, lines: list[bytes]) -> dict:
    episodes = {}
    fields = ("case", "hz", "release", "outcome")
    with (folder / "episodes.jsonl").open("w") as stream:
        for line in lines:
            episode = save_episode(line, folder, stream, fields)
            episodes.setdefault(episode.case.family, []).append(episode.outcome)
    return {family: summarize(rows) for family, rows in episodes.items()}


def measure_tiny(folder: Path, path: Path, parameters: int, hz: int) -> dict:
    bridge = compile_bridge(folder)
    module = path.read_bytes()
    start = time.perf_counter()
    trace = subprocess.check_output(
        ["node", HOST, bridge, path.resolve(), "dev", "--count"]
    )
    elapsed = time.perf_counter() - start
    peak, *lines, decisions = trace.splitlines(keepends=True)
    return {
        "split": "dev",
        "revision": revision(),
        "host": subprocess.check_output(["node", "--version"], text=True).strip(),
        "module": str(path),
        "module_sha256": hashlib.sha256(module).hexdigest(),
        "raw_bytes": len(module),
        "gzip9_mtime0_bytes": len(gzip.compress(module, 9, mtime=0)),
        "parameters_int8": parameters,
        "hz": hz,
        "peak_idle_px": json.loads(peak),
        "seconds": elapsed,
        "decisions": int(decisions),
        "trace_sha256": hashlib.sha256(trace).hexdigest(),
        "families": save_episodes(folder, lines),
    }
