"""Short matched architecture diagnostic. Never used to choose deployment weights."""

import argparse
import gzip
import hashlib
import json
import os
import statistics
import subprocess
import sys
import time
from functools import partial
from pathlib import Path

import torch
from experiment import Record, read_log
from flight import FlightBatch
from pilot import (
    BASE_INERTIA,
    JETS,
    MEMORY,
    OBSERVATIONS,
    PHYSICS_HZ,
    Dynamics,
    Pilot,
    observe,
)
from torch import nn
from warmup import REPEATS, nominal_step

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from evaluation.metrics import Episode, compare
from evaluation.runner import Suite

SEEDS = (41, 43, 47)
ARMS = ("gru32", "feedforward", "informed", "gru8")
HZ = 60
STEPS = PHYSICS_HZ // HZ
WARMUP = 480
EXAMPLES = 256
UPDATES = 144
WORLDS = 384
TICKS = HZ // 3


class Controller(nn.Module):
    def __init__(self, arm):
        super().__init__()
        self.width = 8 if arm == "gru8" else MEMORY
        self.informed = arm == "informed"
        self.recurrent = arm != "feedforward"
        if self.recurrent:
            extra = 5 + JETS if self.informed else 0
            self.cell = nn.GRUCell(OBSERVATIONS + extra, self.width)
            self.head = nn.Linear(self.width, JETS)
        else:
            self.head = nn.Sequential(
                nn.Linear(OBSERVATIONS, 49),
                nn.Tanh(),
                nn.Linear(49, 72),
                nn.Tanh(),
                nn.Linear(72, JETS),
            )

    def forward(self, pose, prior, h, dynamics: Dynamics | None = None):
        x = observe(pose, prior)
        if self.informed:
            if dynamics is None:
                extra = x.new_tensor([-1, 0, 0, 0, BASE_INERTIA] + [1] * JETS).expand(
                    len(x), -1
                )
            else:
                gravity, enabled, mass, qx, qy, inertia = dynamics
                data = torch.stack([gravity / 5, mass - 1, qx, qy, inertia], -1)
                extra = torch.cat([data, enabled], -1)
            x = torch.cat([x, extra], -1)
        if self.recurrent:
            h = self.cell(x, h)
            x = h
        return Pilot.throttle(self.head(x)), h


def fit(root: Path, arm: str, seed: int):
    config = argparse.Namespace(
        arm=arm,
        seed=seed,
        hz=HZ,
        warmup=WARMUP,
        examples=EXAMPLES,
        updates=UPDATES,
        worlds=WORLDS,
        ticks=TICKS,
    )
    record = Record(root / f"{arm}-{seed}", config)
    torch.manual_seed(seed)
    model = Controller(arm)
    # Restart the data stream independently of parameter initialization.
    torch.manual_seed(seed + 1000)
    optimizer = torch.optim.Adam(model.parameters(), lr=0.004)
    for _ in range(WARMUP):
        loss = nominal_step(optimizer, model, EXAMPLES, model.width)
    warm_decisions = WARMUP * EXAMPLES * REPEATS
    record.write(stage="nominal", decisions=warm_decisions, loss=loss.item())
    train_flight(model, record, warm_decisions)
    export(model, record.path)


def train_flight(model: Controller, record: Record, warm_decisions: int):
    optimizer = torch.optim.Adam(model.parameters(), lr=0.002)
    for update in range(1, UPDATES + 1):
        if (update - 1) % 6 == 0:
            flight = FlightBatch(WORLDS, model.width, broad=True)
        else:
            flight.detach()
        request = partial(model, dynamics=flight.dynamics)
        loss = flight.trajectory_loss(request, TICKS, STEPS)
        optimizer.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(model.parameters(), 0.5, error_if_nonfinite=True)
        optimizer.step()
        if update == UPDATES * 4 // 5:
            optimizer.param_groups[0]["lr"] = 0.0003
        if update % 48 == 0:
            record.write(
                stage="flight",
                update=update,
                loss=loss.item(),
                decisions=warm_decisions + update * WORLDS * TICKS,
                steps=STEPS * update * WORLDS * TICKS,
            )


@torch.no_grad()
def export(model: Controller, folder: Path):
    packed = nn.utils.parameters_to_vector(model.parameters()).numpy()
    packed.astype("<f4").tofile(folder / "model.bin")

    def dense(weights, bias):
        return {"weight": weights.tolist(), "bias": bias.tolist()}

    if model.recurrent:
        first = dense(model.cell.weight_ih, model.cell.bias_ih)
        second = dense(model.cell.weight_hh, model.cell.bias_hh)
        output = dense(model.head.weight, model.head.bias)
    else:
        first, second, output = [
            dense(layer.weight, layer.bias)
            for layer in model.head
            if isinstance(layer, nn.Linear)
        ]
    h = torch.zeros(1, model.width)
    prior = torch.zeros(1, JETS)
    probe = []
    for _ in range(16):
        prior, h = model(torch.zeros(1, 6), prior, h)
        probe.append(prior[0].tolist())
    payload = {
        "first": first,
        "second": second,
        "output": output,
        "memory": model.width if model.recurrent else 0,
        "informed": model.informed,
        "probe": probe,
    }
    (folder / "network.json").write_text(json.dumps(payload, allow_nan=False))


def flights(folder: Path):
    data = (folder / "flights.jsonl").read_bytes()
    (folder / "flights.jsonl.gz").write_bytes(gzip.compress(data, 1, mtime=0))
    idle, *rows = data.splitlines()
    results = []
    decisions = HZ * 60
    for line in rows:
        flight = json.loads(line)
        results.append(Episode.from_record(flight))
        decisions += len(flight["requests"])
    Suite("dev").check_roster(results)
    model = (folder / "model.bin").read_bytes()
    meta = {
        "parameters": len(model) // 4,
        "sha256": hashlib.sha256(model).hexdigest(),
        "trace_sha256": hashlib.sha256(data).hexdigest(),
        "peak_idle_px": json.loads(idle),
        "evaluation_decisions": decisions,
        "training": read_log(folder),
    }
    return results, meta


def seed_report(root: Path, seed: int) -> dict:
    results = {arm: flights(root / f"{arm}-{seed}") for arm in ARMS}
    baseline, _ = results["gru32"]
    arms = {}
    for arm, (cases, metadata) in results.items():
        families = {}
        for family, paired in compare(cases, baseline).items():
            families[family] = {
                **paired["candidate"],
                "gains": paired["gains"],
                "regressions": paired["regressions"],
            }
        standard = [
            summary
            for family, summary in families.items()
            if family not in ("opening", "surprise")
        ]
        arms[arm] = {
            **metadata,
            "standard_holds": sum(s["wins"] for s in standard),
            "standard_n": sum(s["n"] for s in standard),
            "families": families,
        }
    return arms


def compare_architectures(root: Path):
    torch.set_num_threads(1)
    for seed in SEEDS:
        for arm in ARMS:
            fit(root, arm, seed)
    start = time.perf_counter()
    subprocess.run(
        [
            "cargo",
            "test",
            "--release",
            "--locked",
            "--test",
            "ablation",
            "--",
            "--ignored",
        ],
        env={**os.environ, "ABLATION_DIR": str(root.resolve())},
        check=True,
    )
    report = {
        "purpose": "Short matched final checkpoints, development only. Independent of deployment selection.",
        "hz": HZ,
        "initialization": "Zero hidden state and prior requests on every episode reset. All arms retain prior requests as input.",
        "training": (
            f"{WARMUP} Adam updates at 0.004 on nominal inverse dynamics. "
            f"{UPDATES} Adam updates on differentiable free flight starting at 0.002 "
            f"and dropping to 0.0003 after update {UPDATES * 4 // 5}. One CPU thread."
        ),
        "informed_features": "Gravity, mass, center-of-mass offset, inertia and eight health flags",
        "comparison": (
            "Gains and regressions are paired against GRU32 at the same seed. "
            "Descriptive Wilson 95% intervals apply to each family and seed. Settling times in seconds."
        ),
        "evaluation_seconds": time.perf_counter() - start,
        "seeds": {seed: seed_report(root, seed) for seed in SEEDS},
    }
    report["spread"] = {}
    for arm in ARMS:
        scores = [arms[arm]["standard_holds"] for arms in report["seeds"].values()]
        report["spread"][arm] = {
            "holds_of_384": scores,
            "mean": statistics.mean(scores),
            "stdev": statistics.stdev(scores),
        }
    (root / "ablation.json").write_text(
        json.dumps(report, indent=2, allow_nan=False) + "\n"
    )
    print(report["spread"])


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    compare_architectures(args.out)
