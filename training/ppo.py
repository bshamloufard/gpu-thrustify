"""Update the full recurrent pilot on the Rust simulator, walls included."""

import time
from dataclasses import asdict, dataclass

import torch
from thrustify.dynamics import PHYSICS_HZ
from thrustify.experiment import (
    RunLog,
    TrainingConfig,
    positive_float,
    positive_int,
    training_parser,
)
from thrustify.pilot import Pilot
from thrustify.recurrent_ppo import CriticTrainer


@dataclass(frozen=True)
class PPOConfig(TrainingConfig):
    model: str
    worlds: int
    lr: float
    noise: float


def train(config: PPOConfig) -> None:
    torch.set_num_threads(1)
    torch.manual_seed(config.seed)
    scenarios = torch.Generator().manual_seed(config.seed + 1)
    log = RunLog(config.out, config)
    pilot, hz = Pilot.load(config.model)
    trainer = CriticTrainer(pilot, hz, lr=config.lr, noise=config.noise)
    start = time.perf_counter()
    for update, statistics in trainer.fit(config.updates, config.worlds, scenarios):
        pilot.export(log.folder / f"{update}.bin", hz)
        decisions = update * trainer.decisions_per_rollout * config.worlds
        log.write(
            update=update,
            hz=hz,
            decisions=decisions,
            steps=decisions * (PHYSICS_HZ // hz),
            decisions_per_second=decisions / (time.perf_counter() - start),
            **asdict(statistics),
        )


def parse_config() -> PPOConfig:
    parser = training_parser(seed=23, updates=8)
    parser.add_argument("--model", required=True)
    parser.add_argument("--worlds", type=positive_int, default=512)
    parser.add_argument("--lr", type=positive_float, default=3e-5)
    parser.add_argument("--noise", type=positive_float, default=0.04)
    return PPOConfig(**vars(parser.parse_args()))


if __name__ == "__main__":
    train(parse_config())
