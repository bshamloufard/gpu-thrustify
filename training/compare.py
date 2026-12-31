"""Short matched architecture diagnostic. Never used to choose deployment weights."""

import argparse
import gzip
import hashlib
import json
import os
import statistics
import subprocess
import time
from dataclasses import dataclass
from functools import partial
from pathlib import Path

import torch
from thrustify.architectures import ARCHITECTURES, InformedPolicy, export_network
from thrustify.experiment import RunLog, read_log
from thrustify.flight import FlightBatch
from thrustify.objectives import NOMINAL_DECISIONS, nominal_loss, trajectory_loss
from thrustify.optimizer import ClippingAdam
from thrustify.pilot import Policy

from evaluation.episode import Episode
from evaluation.metrics import Summary, compare
from evaluation.report import write_json
from evaluation.runner import Suite

SEEDS = (41, 43, 47)
BASELINE = "gru32"
SPECIAL_FAMILIES = ("opening", "surprise")


@dataclass(frozen=True)
class ArmConfig:
    arm: str
    seed: int
    hz: int = 60
    warmup: int = 480
    examples: int = 256
    updates: int = 144
    worlds: int = 384
    ticks: int = hz // 3

    @property
    def warmup_decisions(self) -> int:
        return self.warmup * self.examples * NOMINAL_DECISIONS


METHOD = {
    "purpose": (
        "Short matched final checkpoints, development only. Independent of deployment selection."
    ),
    "hz": ArmConfig.hz,
    "initialization": (
        "Zero hidden state and prior requests on every episode reset. "
        "All arms retain prior requests as input."
    ),
    "training": (
        f"{ArmConfig.warmup} Adam updates at 0.004 on nominal inverse dynamics. "
        f"{ArmConfig.updates} Adam updates on differentiable free flight starting at 0.002 "
        f"and dropping to 0.0003 after update {ArmConfig.updates * 4 // 5}. One CPU thread."
    ),
    "informed_features": "Gravity, mass, center-of-mass offset, inertia and eight health flags",
    "comparison": (
        "Gains and regressions are paired against GRU32 at the same seed. "
        "Descriptive Wilson 95% intervals apply to each family and seed. Settling times in seconds."
    ),
}


@dataclass(frozen=True)
class FamilyResult(Summary):
    gains: int
    regressions: int


@dataclass(frozen=True)
class ArmResult:
    parameters: int
    sha256: str
    trace_sha256: str
    peak_idle_px: float
    evaluation_decisions: int
    training: list[dict]
    standard_holds: int
    standard_n: int
    families: dict[str, FamilyResult]


@dataclass(frozen=True)
class Trace:
    folder: Path
    sha256: str
    peak_idle_px: float
    decisions: int
    episodes: list[Episode]


def compare_architectures(root: Path) -> None:
    torch.set_num_threads(1)
    for seed in SEEDS:
        for arm in ARCHITECTURES:
            train(root / f"{arm}-{seed}", ArmConfig(arm, seed))
    start = time.perf_counter()
    fly_development_suite(root)
    evaluation_seconds = time.perf_counter() - start
    seeds = {seed: score_seed(root, seed) for seed in SEEDS}
    spread = {arm: describe_spread(arm, seeds) for arm in ARCHITECTURES}
    report = {**METHOD, "evaluation_seconds": evaluation_seconds, "seeds": seeds, "spread": spread}
    write_json(root / "ablation.json", report)
    print(spread)


def train(folder: Path, config: ArmConfig) -> None:
    log = RunLog(folder, config)
    torch.manual_seed(config.seed)
    policy = ARCHITECTURES[config.arm]()
    # Every arm sees the same data, however many numbers its weights drew.
    torch.manual_seed(config.seed + 1000)
    warm_up(policy, config, log)
    train_on_flights(policy, config, log)
    export_network(policy, folder)


def warm_up(policy: Policy, config: ArmConfig, log: RunLog) -> None:
    optimizer = ClippingAdam(policy.parameters(), lr=0.004)
    for _ in range(config.warmup):
        loss = nominal_loss(policy, config.examples)
        optimizer.minimize(loss)
    log.write(stage="nominal", decisions=config.warmup_decisions, loss=loss.item())


def train_on_flights(policy: Policy, config: ArmConfig, log: RunLog) -> None:
    optimizer = ClippingAdam(policy.parameters(), lr=0.002, max_norm=0.5)
    flight = FlightBatch(policy, config.worlds, config.hz)
    for update in range(1, config.updates + 1):
        flight.next_window(broad=True)
        decide = policy.decide
        if isinstance(policy, InformedPolicy):
            decide = partial(policy.decide, dynamics=flight.dynamics)
        loss = trajectory_loss(flight, decide)
        optimizer.minimize(loss)
        if update == config.updates * 4 // 5:
            optimizer.set_learning_rate(0.0003)
        if update % 48 == 0:
            log.write(
                stage="flight",
                update=update,
                loss=loss.item(),
                decisions=config.warmup_decisions + flight.decisions,
                steps=flight.steps,
            )


def fly_development_suite(root: Path) -> None:
    command = "cargo test --release --locked --test ablation -- --ignored"
    environment = {**os.environ, "ABLATION_DIR": str(root.resolve())}
    subprocess.run(command.split(), env=environment, check=True)


def score_seed(root: Path, seed: int) -> dict[str, ArmResult]:
    traces = {arm: read_trace(root / f"{arm}-{seed}") for arm in ARCHITECTURES}
    baseline = traces[BASELINE].episodes
    return {arm: score(trace, baseline) for arm, trace in traces.items()}


def read_trace(folder: Path) -> Trace:
    content = (folder / "flights.jsonl").read_bytes()
    (folder / "flights.jsonl.gz").write_bytes(gzip.compress(content, 1, mtime=0))
    peak_idle_px, *lines = content.splitlines()
    flights = [json.loads(line) for line in lines]
    episodes = [Episode.from_record(flight) for flight in flights]
    Suite("dev").check_roster(episodes)
    idle_decisions = 60 * ArmConfig.hz
    return Trace(
        folder=folder,
        sha256=hashlib.sha256(content).hexdigest(),
        peak_idle_px=json.loads(peak_idle_px),
        decisions=idle_decisions + sum(len(flight["requests"]) for flight in flights),
        episodes=episodes,
    )


def score(trace: Trace, baseline: list[Episode]) -> ArmResult:
    weights = (trace.folder / "model.bin").read_bytes()
    families = {}
    for family, pair in compare(trace.episodes, baseline).items():
        families[family] = FamilyResult(
            **vars(pair.candidate), gains=pair.gains, regressions=pair.regressions
        )
    standard = [result for family, result in families.items() if family not in SPECIAL_FAMILIES]
    return ArmResult(
        parameters=len(weights) // 4,
        sha256=hashlib.sha256(weights).hexdigest(),
        trace_sha256=trace.sha256,
        peak_idle_px=trace.peak_idle_px,
        evaluation_decisions=trace.decisions,
        training=read_log(trace.folder),
        standard_holds=sum(result.wins for result in standard),
        standard_n=sum(result.n for result in standard),
        families=families,
    )


def describe_spread(arm: str, seeds: dict[int, dict[str, ArmResult]]) -> dict:
    holds = [arms[arm].standard_holds for arms in seeds.values()]
    return {"holds_of_384": holds, "mean": statistics.mean(holds), "stdev": statistics.stdev(holds)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    compare_architectures(parser.parse_args().out)
