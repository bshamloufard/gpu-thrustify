"""Train the two sub-kilobyte pilots on synthetic flights."""

import argparse
from collections.abc import Callable
from dataclasses import dataclass

import torch
from compact.encoding import pack_micro, pack_mirror
from compact.fixed_point import RoundedPolicy
from compact.policy import CONTROL_HZ, MICRO, MIRROR, Design, SharedPilot
from thrustify.experiment import RunLog
from thrustify.flight import FlightBatch
from thrustify.objectives import WallTask, nominal_loss, trajectory_loss, wall_loss
from thrustify.optimizer import ClippingAdam

WORLDS = 256
WARMUP_UPDATES = 1500
SIZE_LIMIT_BYTES = 1000
WALL_TASK = WallTask(count=128, decisions=4, speed=0.3, tilt=0.42, turn_shortest_way=True)


@dataclass(frozen=True)
class Stage:
    refine: bool
    updates: int
    schedule: int
    lr: float
    approach: float
    wall_weight: float = 0.0
    idle: bool = False


@dataclass(frozen=True)
class Recipe:
    design: Design
    base: Stage
    refinement: Stage
    pack: Callable[[SharedPilot], bytes]
    file_name: str


RECIPES = {
    "micro": Recipe(
        design=MICRO,
        base=Stage(refine=False, updates=1800, schedule=1800, lr=0.0025, approach=0.16),
        refinement=Stage(
            refine=True,
            updates=600,
            schedule=900,
            lr=0.0007,
            approach=0.24,
            wall_weight=0.008,
            idle=True,
        ),
        pack=pack_micro,
        file_name="micro.mjs",
    ),
    "mirror": Recipe(
        design=MIRROR,
        base=Stage(refine=False, updates=1350, schedule=1800, lr=0.0025, approach=0.16),
        refinement=Stage(
            refine=True, updates=750, schedule=750, lr=0.00055, approach=0.24, wall_weight=0.004
        ),
        pack=pack_mirror,
        file_name="mirror.bin",
    ),
}


@dataclass(frozen=True)
class MicroConfig:
    model: str
    seed: int
    out: str


def train(config: MicroConfig) -> None:
    torch.set_num_threads(1)
    recipe = RECIPES[config.model]
    log = RunLog(config.out, config)
    torch.manual_seed(config.seed)
    base = SharedPilot(recipe.design)
    warm_up(base, log)
    train_on_flights(base, recipe.base, log)
    torch.save(base.state_dict(), log.folder / "base.pt")

    torch.manual_seed(config.seed)
    refined = SharedPilot(recipe.design)
    refined.load_state_dict(base.state_dict())
    train_on_flights(refined, recipe.refinement, log)
    torch.save(refined.state_dict(), log.folder / "refined.pt")

    artifact = recipe.pack(refined)
    if len(artifact) >= SIZE_LIMIT_BYTES:
        raise ValueError(f"Over budget at {len(artifact)} bytes")
    (log.folder / recipe.file_name).write_bytes(artifact)
    log.write(artifact=recipe.file_name, size=len(artifact))


def warm_up(pilot: SharedPilot, log: RunLog) -> None:
    optimizer = ClippingAdam(pilot.parameters(), lr=0.005)
    for update in range(1, WARMUP_UPDATES + 1):
        loss = nominal_loss(pilot, examples=384, memory_scale=0.12)
        optimizer.minimize(loss)
        if update % 500 == 0:
            log.write(warm=update, cost=loss.item())


def train_on_flights(pilot: SharedPilot, stage: Stage, log: RunLog) -> None:
    optimizer = ClippingAdam(pilot.parameters(), lr=stage.lr, max_norm=0.5)
    flight = FlightBatch(pilot, WORLDS, CONTROL_HZ)
    for update in range(stage.updates):
        progress = update / stage.schedule
        optimizer.set_learning_rate(stage.lr * lr_multiplier(progress))
        is_new_flight = flight.next_window(broad=stage.refine or progress > 0.2)
        rounded = stage.refine or progress >= 0.7
        policy = RoundedPolicy(pilot, pilot.design.precision) if rounded else pilot
        loss = trajectory_loss(
            flight,
            policy.decide,
            approach=stage.approach if progress >= 0.4 else 0.0,
            idle=stage.idle and is_new_flight,
        )
        if stage.wall_weight:
            loss = loss + stage.wall_weight * wall_loss(policy, WALL_TASK)
        optimizer.minimize(loss)
        if (update + 1) % 150 == 0:
            log.write(refine=stage.refine, update=update + 1, loss=loss.item(), steps=flight.steps)


def lr_multiplier(progress: float) -> float:
    if progress < 0.4:
        return 1
    if progress < 0.65:
        return 0.48
    if progress < 0.9:
        return 0.24
    return 0.08


def parse_config() -> MicroConfig:
    parser = argparse.ArgumentParser()
    parser.add_argument("model", choices=RECIPES)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--out", required=True)
    return MicroConfig(**vars(parser.parse_args()))


if __name__ == "__main__":
    train(parse_config())
