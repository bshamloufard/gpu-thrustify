"""Matched post-training trial on the 10-unit mirrored GRU, evaluated on development only."""

import argparse
import json
import subprocess
from pathlib import Path

import torch
from benchmark import Benchmark
from compact.encoding import export
from compact.policy import HZ, RECIPES, SharedPilot
from experiment import Record
from ppo import Trainer

WORLDS = 256
UPDATES = 12
SEEDS = (41, 43, 47)


def fit(checkpoint, folder, seed, relative):
    config = argparse.Namespace(
        seed=seed,
        relative=relative,
        worlds=WORLDS,
        updates=UPDATES,
        lr=3e-5,
        noise=0.04,
    )
    log = Record(folder, config)
    torch.manual_seed(seed)
    actor = SharedPilot(RECIPES["mirror"])
    actor.load_state_dict(checkpoint)
    trainer = Trainer(actor, HZ, lr=config.lr, noise=config.noise, relative=relative)
    # Both arms draw identical exploration noise, regardless of critic initialization.
    torch.manual_seed(seed + 1)
    scenarios = torch.Generator().manual_seed(seed + 2)
    for update, stats in trainer.fit(UPDATES, WORLDS, scenarios):
        log.write(update=update, **stats)
    return export(actor)


def compare_returns(checkpoint, out):
    torch.set_num_threads(1)
    weights = torch.load(checkpoint, map_location="cpu", weights_only=True)
    baseline = SharedPilot(RECIPES["mirror"])
    baseline.load_state_dict(weights)
    frozen = Path("models/mirror.bin").read_bytes()
    if export(baseline) != frozen:
        raise ValueError("Expected the seed-17 Mirror refinement checkpoint")
    benchmark = Benchmark(out)
    subprocess.run(["cargo", "build", "--locked", "--release", "--lib"], check=True)

    def score(name, payload):
        return benchmark.score(out / name / "evaluation", f"{name}.bin", payload)

    original = score("frozen", frozen)
    results = {"frozen": original.metadata}
    for seed in SEEDS:
        for method in ("ppo", "relative"):
            name = f"{method}-{seed}"
            payload = fit(weights, out / name, seed, method == "relative")
            (out / name / "mirror.bin").write_bytes(payload)
            run = score(name, payload)
            changed = sum(a != b for a, b in zip(payload, frozen, strict=True))
            results[name] = {
                **run.metadata,
                "families": run.against(original),
                "changed": changed,
            }
            print(name, run.metadata["peak_idle_px"], run.wins, flush=True)
    benchmark.verify(out.glob("*/evaluation/*.json.gz"))
    (out / "results.json").write_text(
        json.dumps(results, indent=2, allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    compare_returns(args.checkpoint, args.out)
