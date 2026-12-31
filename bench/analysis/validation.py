from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from cases import VERIFICATION
from records import Record, page_files, read_lines

from .app import SiteTrial

# Native snapshots end the words of every button with its settled tick or verdict.
WORDS_PER_BUTTON = 47

Outcomes = dict[int, list[float]]


@dataclass(frozen=True)
class Parity(Record):
    type = "parity"
    label: str
    backend: str
    kind: int
    mismatches: int
    different: list[int]
    outcomes: list[float]
    gpu_differences: int | None = None

    def flags(self, native: Outcomes) -> Iterator[str]:
        if self.backend == "simd" and (self.mismatches or self.different):
            yield "SIMD differs"
        if self.backend in ("gpu", "gpu-pair") and self.different:
            yield "FP32 settling mismatch"
        if self.backend == "gpu-pair" and self.gpu_differences != 0:
            yield "GPU+ differs"
        expected = native.get(self.kind, self.outcomes)
        if self.backend == "wasm" and self.outcomes != expected:
            yield "native verdict mismatch"


@dataclass(frozen=True)
class WasmReplay(Record):
    type = "replay"
    mismatches: int


@dataclass(frozen=True)
class RuntimeReplay(Record):
    type = "runtime"
    different: int


def validation_flags(folder: Path) -> list[list[str]]:
    native = native_outcomes(folder)
    flags = []
    for browser, mode, file in page_files(folder):
        for flag in stage_flags(file, native):
            flags.append([browser, mode, *flag])
    return flags


def stage_flags(file: Path, native: Outcomes) -> Iterator[list[str]]:
    records = read_lines(file)
    if records[-1]["type"] != "done":
        yield ["incomplete"]
    if not all(record["visible"] for record in records):
        yield ["hidden"]
    for replay in WasmReplay.read(file):
        if replay.mismatches:
            yield ["Wasm replay differs"]
    for replay in RuntimeReplay.read(file):
        if replay.different:
            yield ["GPU runtime differs"]
    for parity in Parity.read(file):
        for flag in parity.flags(native):
            yield [parity.label, flag]
    for trial in SiteTrial.read(file):
        if trial.verdicts != native.get(VERIFICATION.kind, trial.verdicts):
            yield [trial.label, "website verdict mismatch"]


def native_outcomes(folder: Path) -> Outcomes:
    return {
        raw["kind"]: raw["states"][WORDS_PER_BUTTON - 1 :: WORDS_PER_BUTTON]
        for raw in read_lines(folder / "native.jsonl")
        if raw["states"]
    }


def parity_rows(folder: Path) -> list[dict]:
    omitted = ["type", "mode", "t", "visible", "outcomes"]
    return [
        {"browser": browser, "stage": mode}
        | {name: value for name, value in raw.items() if name not in omitted}
        for browser, mode, file in page_files(folder)
        for raw in read_lines(file)
        if raw["type"] == Parity.type
    ]
