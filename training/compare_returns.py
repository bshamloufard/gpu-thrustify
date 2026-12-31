"""Matched post-training trial on the mirrored GRU, scored on development only."""

import argparse
from dataclasses import asdict, dataclass
from pathlib import Path

import torch
from compact.encoding import pack_mirror
from compact.policy import CONTROL_HZ, MIRROR, SharedPilot
from thrustify.experiment import RunLog
from thrustify.recurrent_ppo import CriticTrainer, RelativeTrainer
from thrustify.wasm_benchmark import Benchmark
from torch import Tensor

from evaluation.report import write_json
from evaluation.toolchain import cargo_build

SEEDS = (41, 43, 47)
TRAINERS = {"ppo": CriticTrainer, "relative": RelativeTrainer}

Weights = dict[str, Tensor]


@dataclass(frozen=True)
class TrialConfig:
    seed: int
    relative: bool
    worlds: int = 256
    updates: int = 12
    lr: float = 3e-5
    noise: float = 0.04


def compare_returns(checkpoint: Path, out: Path) -> None:
    torch.set_num_threads(1)
    weights = torch.load(checkpoint, map_location="cpu", weights_only=True)
    frozen = Path("models/mirror.bin").read_bytes()
    if pack_mirror(load_mirror(weights)) != frozen:
        raise ValueError("Expected the seed-17 Mirror refinement checkpoint")
    benchmark = Benchmark(out)
    cargo_build("--lib")
    frozen_run = benchmark.score("frozen.bin", frozen, out / "frozen/evaluation")
    results = {"frozen": frozen_run.to_json()}
    for seed in SEEDS:
        for method in TRAINERS:
            name = f"{method}-{seed}"
            tuned = fine_tune(weights, method, seed, out / name)
            run = benchmark.score(f"{name}.bin", tuned, out / name / "evaluation")
            results[name] = {
                **run.to_json(),
                "families": run.against(frozen_run).families,
                "changed": sum(a != b for a, b in zip(tuned, frozen, strict=True)),
            }
            print(name, run.peak_idle_px, run.wins, flush=True)
    benchmark.verify(out.glob("*/evaluation/*.json.gz"))
    write_json(out / "results.json", results)


def fine_tune(weights: Weights, method: str, seed: int, folder: Path) -> bytes:
    config = TrialConfig(seed, relative=method == "relative")
    log = RunLog(folder, config)
    torch.manual_seed(seed)
    pilot = load_mirror(weights)
    trainer = TRAINERS[method](pilot, CONTROL_HZ, lr=config.lr, noise=config.noise)
    # Both methods explore with the same noise, although only one initializes a critic.
    torch.manual_seed(seed + 1)
    scenarios = torch.Generator().manual_seed(seed + 2)
    for update, statistics in trainer.fit(config.updates, config.worlds, scenarios):
        log.write(update=update, **asdict(statistics))
    tuned = pack_mirror(pilot)
    (folder / "mirror.bin").write_bytes(tuned)
    return tuned


def load_mirror(weights: Weights) -> SharedPilot:
    pilot = SharedPilot(MIRROR)
    pilot.load_state_dict(weights)
    return pilot


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    compare_returns(args.checkpoint, args.out)
