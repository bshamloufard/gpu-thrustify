import json
import random
import subprocess
import time
from dataclasses import dataclass
from itertools import product
from pathlib import Path
from threading import Event

from cases import BUTTON_COUNTS, COMBINED, OPERATIONS, PHYSICS, SEED, SWEEP, VERIFICATION, Workload
from records import append_record

from .commands import output
from .sensors import LOAD_INTERVAL_S, install_macmon, sample_chip, start_sampler

REPETITIONS = 3


@dataclass(frozen=True)
class Case:
    buttons: int
    workload: Workload
    iterations: int

    def command(self, blocks: int) -> list[str]:
        """The program runs for five seconds if the number of blocks is zero."""
        arguments = self.buttons, self.workload.kind, self.iterations, blocks
        return ["target/release/examples/benchmark", *map(str, arguments)]


ENERGY_CASES = [Case(1, COMBINED, 512), Case(256, COMBINED, 32), Case(4096, COMBINED, 4)]


def run_native(folder: Path) -> None:
    cases = [
        Case(buttons, operation, block_iterations(buttons, operation))
        for buttons, operation in product(BUTTON_COUNTS, OPERATIONS)
    ]
    cases += [Case(256, SWEEP, 1200), Case(256, VERIFICATION, 1)]
    measure(cases, folder / "native.jsonl", keep_states=True)


def block_iterations(buttons: int, operation: Workload) -> int:
    operations, highest = (131072, 8192) if operation == PHYSICS else (8192, 2048)
    return max(4, min(highest, operations // buttons))


def run_native_serial(folder: Path) -> None:
    cases = [
        Case(buttons, operation, max(1, min(32, 4096 // buttons)))
        for buttons, operation in product(BUTTON_COUNTS, OPERATIONS)
    ]
    measure(cases, folder / "native-serial.jsonl")


def measure(cases: list[Case], file: Path, keep_states: bool = False) -> None:
    rng = random.Random(SEED)
    for rep in range(REPETITIONS):
        rng.shuffle(cases)
        for case in cases:
            is_trial = case.workload.is_trial
            result = json.loads(output(*case.command(blocks=1 if is_trial else 3)))
            record = {
                "type": "native",
                "n": case.buttons,
                "kind": case.workload.kind,
                "iterations": case.iterations,
                "trial": rep,
                "us": result["us"],
            }
            if keep_states:
                is_reference = is_trial and rep == 0
                record["states"] = result["states"] if is_reference else None
            append_record(file, record)


def run_native_energy(folder: Path) -> None:
    install_macmon()
    stop = Event()
    chip_sampler = start_sampler(sample_chip, folder / "native-chip.jsonl", stop)
    rng = random.Random(SEED)
    try:
        for rep in range(REPETITIONS):
            for case in rng.sample(ENERGY_CASES, len(ENERGY_CASES)):
                measure_energy(case, rep, folder)
    finally:
        stop.set()
        chip_sampler.join(3)


def measure_energy(case: Case, rep: int, folder: Path) -> None:
    command = case.command(blocks=0)
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as process:
        while process.poll() is None:
            time.sleep(LOAD_INTERVAL_S)
            if process.poll() is None:
                sample_process(process.pid, folder / "native-power-sensors.jsonl")
        if process.returncode != 0:
            raise RuntimeError("Native benchmark failed")
        window = json.load(process.stdout)
    record = {"type": "energy", "name": "native", "n": case.buttons, "rep": rep}
    append_record(folder / "native-power.jsonl", record | window)


def sample_process(pid: int, file: Path) -> None:
    command = ["ps", "-p", str(pid), "-o", "%cpu=,rss="]
    usage = subprocess.run(command, capture_output=True, text=True)
    if usage.returncode != 0:
        return
    cpu, memory = usage.stdout.split()
    sample = {
        "t": time.time(),
        "cpuPct": float(cpu),
        "rssKiB": int(memory),
        "gpuPct": None,
        "gpuBytes": None,
    }
    append_record(file, sample)
