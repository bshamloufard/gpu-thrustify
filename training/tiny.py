"""Distill an 8-unit GRU, round its weights and score the module that the page runs."""

import argparse
import hashlib
from dataclasses import dataclass
from pathlib import Path

import torch
from compact.fixed_point import RoundedPolicy
from compact.policy import CONTROL_HZ
from compact.tiny_pilot import PRECISION, TinyPilot, tiny_module
from thrustify.dynamics import JET_WRENCHES
from thrustify.experiment import RunLog, read_log
from thrustify.flight import FlightBatch
from thrustify.objectives import settling_cost
from thrustify.optimizer import ClippingAdam
from thrustify.pilot import Pilot
from thrustify.wasm_benchmark import measure_module
from torch import Tensor

from evaluation.report import write_json

WORLDS = 64
MODULE = Path("web/tiny.js")


@dataclass(frozen=True)
class TinyConfig:
    teacher: str
    out: str
    seed: int
    measure_only: bool


def main(config: TinyConfig) -> None:
    folder = Path(config.out)
    if config.measure_only:
        folder.mkdir(parents=True)
    else:
        MODULE.write_bytes(tiny_module(distill(config)))
    report = measure_module(folder, MODULE, TinyPilot().parameter_count, CONTROL_HZ)
    if not config.measure_only:
        report["training"] = describe_training(config)
    write_json(folder / "tiny.json", report)
    print(folder / "tiny.json")


def distill(config: TinyConfig) -> bytes:
    torch.set_num_threads(1)
    torch.manual_seed(config.seed)
    teacher, hz = Pilot.load(config.teacher)
    if hz != CONTROL_HZ:
        raise ValueError("distillation requires a 60 Hz teacher")
    teacher.requires_grad_(False)
    log = RunLog(config.out, config)
    distillation = Distillation(teacher, log)
    distillation.imitate(updates=400, lr=0.008)
    distillation.train_on_flights(updates=800, lr=0.003)
    distillation.train_on_flights(updates=400, lr=0.0007, rounded=True)
    weights = distillation.student.packed_weights()
    (log.folder / "weights.u8").write_bytes(weights)
    return weights


class Distillation:
    def __init__(self, teacher: Pilot, log: RunLog):
        self.teacher = teacher
        self.log = log
        self.student = TinyPilot()
        self.optimizer = ClippingAdam(self.student.parameters(), lr=0.0, max_norm=0.5)
        self.flight = FlightBatch(self.student, WORLDS, CONTROL_HZ, windows_per_flight=5)
        self.updates = 0
        self.teacher_decisions = 0

    def imitate(self, updates: int, lr: float) -> None:
        self.optimizer.set_learning_rate(lr)
        for _ in range(updates):
            if self.flight.next_window(broad=True):
                self.teacher_memory = self.teacher.empty_memory(WORLDS)
            self.learn(self.imitation_loss(), imitating=True)

    def imitation_loss(self) -> Tensor:
        flight = self.flight
        costs = []
        for _ in range(flight.decisions_per_window):
            pose, last_command = flight.pose, flight.last_command
            command, flight.memory = self.student.decide(pose, last_command, flight.memory)
            target, self.teacher_memory = self.teacher.decide(
                pose, last_command, self.teacher_memory
            )
            error = command - target
            costs.append((error @ JET_WRENCHES).square().mean() + error.square().mean())
            flight.advance(target)
            self.teacher_decisions += WORLDS
        return torch.stack(costs).mean()

    def train_on_flights(self, updates: int, lr: float, rounded: bool = False) -> None:
        self.optimizer.set_learning_rate(lr)
        for _ in range(updates):
            self.flight.next_window(broad=True)
            pilot = RoundedPolicy(self.student, PRECISION) if rounded else self.student
            decisions = self.flight.fly(pilot.decide)
            costs = [settling_cost(decision) for decision in decisions]
            self.learn(torch.stack(costs).mean(), imitating=False)

    def learn(self, loss: Tensor, imitating: bool) -> None:
        self.optimizer.minimize(loss)
        self.updates += 1
        if self.updates % 100 == 0:
            self.log.write(
                update=self.updates,
                loss=loss.item(),
                teacher=imitating,
                steps=self.flight.steps,
                decisions=self.flight.decisions + self.teacher_decisions,
            )


def describe_training(config: TinyConfig) -> dict:
    settings, *history = read_log(Path(config.out))
    teacher = Path(config.teacher).read_bytes()
    return {
        "config": settings,
        "history": history,
        "teacher_sha256": hashlib.sha256(teacher).hexdigest(),
    }


def parse_config() -> TinyConfig:
    parser = argparse.ArgumentParser()
    parser.add_argument("--teacher", default="models/incumbent.bin")
    parser.add_argument("--out", required=True)
    parser.add_argument("--seed", type=int, default=37)
    parser.add_argument("--measure-only", action="store_true")
    return TinyConfig(**vars(parser.parse_args()))


if __name__ == "__main__":
    main(parse_config())
