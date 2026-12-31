"""Refine the full recurrent pilot using differentiable flight."""

from dataclasses import dataclass

import torch
from thrustify.dynamics import POSITION, PX_PER_UNIT
from thrustify.experiment import RunLog, TrainingConfig, positive_float, training_parser
from thrustify.flight import FlightBatch
from thrustify.objectives import WallTask, refinement_loss, wall_loss
from thrustify.optimizer import ClippingAdam
from thrustify.pilot import CONTROL_RATES_HZ, Pilot

WORLDS = 384
WALL_TASK = WallTask(count=256, decisions=5, speed=0.25, tilt=0.32, turn_shortest_way=False)


@dataclass(frozen=True)
class RefinementConfig(TrainingConfig):
    model: str
    lr: float
    hz: int
    broad: bool
    wall: bool
    approach: bool


def refine(config: RefinementConfig) -> None:
    torch.set_num_threads(1)
    torch.manual_seed(config.seed)
    pilot, _ = Pilot.load(config.model)
    log = RunLog(config.out, config)
    optimizer = ClippingAdam(pilot.parameters(), lr=config.lr, max_norm=0.5)
    flight = FlightBatch(pilot, WORLDS, config.hz)
    for update in range(1, config.updates + 1):
        flight.next_window(broad=config.broad)
        loss = refinement_loss(flight, pilot.decide, approach=config.approach)
        if config.wall:
            loss = loss + 0.02 * wall_loss(pilot, WALL_TASK)
        optimizer.minimize(loss)
        if update == config.updates * 4 // 5:
            optimizer.set_learning_rate(config.lr * 0.15)
        if update % 120 == 0 or update == config.updates:
            pilot.export(log.folder / f"{update}.bin", config.hz)
            error_px = flight.pose[:, POSITION].norm(dim=1) * PX_PER_UNIT
            log.write(
                update=update,
                loss=loss.item(),
                decisions=flight.decisions,
                steps=flight.steps,
                error_px=error_px.median().item(),
            )


def parse_config() -> RefinementConfig:
    parser = training_parser(seed=19, updates=1200)
    parser.add_argument("--model", required=True)
    parser.add_argument("--lr", type=positive_float, default=0.001)
    parser.add_argument("--hz", type=int, choices=CONTROL_RATES_HZ, default=120)
    parser.add_argument("--broad", action="store_true")
    parser.add_argument("--wall", action="store_true")
    parser.add_argument("--approach", action="store_true")
    return RefinementConfig(**vars(parser.parse_args()))


if __name__ == "__main__":
    refine(parse_config())
