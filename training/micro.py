"""Train the two sub-kilobyte pilots on synthetic flights."""

import argparse

import torch
from compact.encoding import export
from compact.policy import RECIPES, STEPS, SharedPilot
from experiment import Record
from flight import FlightBatch, wall_loss
from torch import nn
from warmup import nominal_step

BATCH = 256
TICKS = 20
WARMUP = 1500
BASE_SCHEDULE = 1800


def warmup(actor, record):
    optimizer = torch.optim.Adam(actor.parameters(), lr=0.005)
    for step in range(1, WARMUP + 1):
        loss = nominal_step(
            optimizer, actor.request, 384, actor.recipe.width, mirrored=True
        )
        if step % 500 == 0:
            record.write(warm=step, cost=loss.item())


def rate_multiplier(progress):
    if progress < 0.4:
        return 1
    if progress < 0.65:
        return 0.48
    return 0.24 if progress < 0.9 else 0.08


def optimize(actor: SharedPilot, record: Record, *, refine: bool):
    recipe = actor.recipe
    updates = recipe.refinement if refine else recipe.base
    schedule = recipe.refinement_schedule if refine else BASE_SCHEDULE
    approach = 0.24 if refine else 0.16
    rate = recipe.rate if refine else 0.0025
    optimizer = torch.optim.Adam(actor.parameters(), lr=rate)
    for i in range(updates):
        progress = i / schedule
        start = i % 6 == 0
        if start:
            flight = FlightBatch(
                BATCH, recipe.width, broad=refine or progress > 0.2, mirrored=True
            )
        else:
            flight.detach()
        optimizer.param_groups[0]["lr"] = rate * rate_multiplier(progress)
        request = actor.quantized() if refine or progress >= 0.7 else actor.request
        loss = flight.trajectory_loss(
            request,
            TICKS,
            STEPS,
            approach=approach if progress >= 0.4 else 0.0,
            idle=refine and start and not recipe.recurrent,
        )
        if refine:
            loss = loss + recipe.wall * wall_loss(request, recipe.width, mirrored=True)
        optimizer.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(actor.parameters(), 0.5, error_if_nonfinite=True)
        optimizer.step()
        if (i + 1) % 150 == 0:
            record.write(
                refine=refine,
                update=i + 1,
                loss=loss.item(),
                steps=STEPS * (i + 1) * BATCH * TICKS,
            )


def train(args):
    torch.set_num_threads(1)
    recipe = RECIPES[args.model]
    record = Record(args.out, args)
    torch.manual_seed(args.seed)
    actor = SharedPilot(recipe)
    warmup(actor, record)
    optimize(actor, record, refine=False)
    torch.save(actor.state_dict(), record.path / "base.pt")
    torch.manual_seed(args.seed)
    refined = SharedPilot(recipe)
    refined.load_state_dict(actor.state_dict())
    optimize(refined, record, refine=True)
    torch.save(refined.state_dict(), record.path / "refined.pt")
    name = "mirror.bin" if recipe.recurrent else "micro.mjs"
    payload = export(refined)
    if len(payload) >= 1000:
        raise ValueError(f"Over budget at {len(payload)} bytes")
    (record.path / name).write_bytes(payload)
    record.write(artifact=name, size=len(payload))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model", choices=RECIPES)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--out", required=True)
    train(parser.parse_args())
