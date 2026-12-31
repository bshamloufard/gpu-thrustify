"""Score JavaScript and binary pilots in one WebAssembly build of the simulator."""

import gzip
import hashlib
import json
import shutil
import subprocess
import time
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

from evaluation.metrics import summarize
from evaluation.runner import Controller, Run, Suite, record_run, save_episode
from evaluation.toolchain import cargo_build, command_output, revision

HOST = Path(__file__).resolve().parents[1] / "tiny-host.mjs"
WASM_TARGET = "wasm32-unknown-unknown"
PUBLIC_SUITES = ("dev", "validation", "stress", "factorial")


class Benchmark:
    def __init__(self, folder: Path, split: str = "dev"):
        folder.mkdir(parents=True)
        self.suite = Suite(split)
        cargo_build("--bin", "bench")
        self.simulator = build_simulator(folder)

    def score(self, name: str, weights: bytes, folder: Path) -> Run:
        return record_run(Controller(name, weights, self.simulator), self.suite, folder)

    def verify(self, tapes: Iterable[Path]) -> None:
        subprocess.run([*self.simulator, "--verify", *sorted(tapes)], check=True)


def build_simulator(folder: Path) -> tuple[str | Path, ...]:
    """Keep the module in the folder and return the command that runs it."""
    cargo_build("--example", "tiny", "--target", WASM_TARGET)
    module = folder / "measure.wasm"
    shutil.copyfile(Path("target") / WASM_TARGET / "release/examples/tiny.wasm", module)
    return "node", HOST, module


def measure_module(folder: Path, path: Path, parameters: int, hz: int) -> dict:
    simulator = build_simulator(folder)
    module = path.read_bytes()
    start = time.perf_counter()
    trace = subprocess.check_output([*simulator, path.resolve(), "dev", "--count"])
    seconds = time.perf_counter() - start
    peak_idle_px, *flights, decisions = trace.splitlines(keepends=True)
    families = defaultdict(list)
    with (folder / "episodes.jsonl").open("w") as log:
        for flight in flights:
            episode = save_episode(flight, folder, log, ("case", "hz", "release", "outcome"))
            families[episode.case.family].append(episode.outcome)
    return {
        "split": "dev",
        "revision": revision(),
        "host": command_output("node", "--version"),
        "module": str(path),
        "module_sha256": hashlib.sha256(module).hexdigest(),
        "raw_bytes": len(module),
        "gzip9_mtime0_bytes": len(gzip.compress(module, 9, mtime=0)),
        "parameters_int8": parameters,
        "hz": hz,
        "peak_idle_px": json.loads(peak_idle_px),
        "seconds": seconds,
        "decisions": int(decisions),
        "trace_sha256": hashlib.sha256(trace).hexdigest(),
        "families": {family: summarize(outcomes) for family, outcomes in families.items()},
    }
