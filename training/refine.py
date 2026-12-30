"""Refine the full recurrent pilot using differentiable flight."""

import torch
from experiment import Record, positive_float, training_parser
from flight import ANGLE, POSITION, SPIN, VELOCITY, FlightBatch, wall_loss
from pilot import CONTROL_RATES, MEMORY, PHYSICS_HZ, Pilot


def flight_loss(actor, flight, steps, ticks, approach):
    loss = 0
    for tick in range(1, ticks + 1):
        previous = flight.prior
        cmd, flight.memory = actor.request(flight.pose, previous, flight.memory)
        pose = flight.step(cmd, steps)
        x, y, vx, vy, angle, spin = pose.unbind(1)
        cost = (
            (x.square() + y.square()) * POSITION
            + (vx.square() + vy.square()) * VELOCITY
            + angle.square() * ANGLE
            + spin.square() * SPIN
        )
        if approach:
            distance = (x.square() + y.square() + 0.001).sqrt()
            gain = 4.5 / (distance + 1.0)
            target_error = (vx + x * gain).square() + (vy + y * gain).square()
            loss = loss + 0.16 * target_error.mean() * tick
        settling = cost.log1p().mean()
        slew = (cmd - previous).square().mean()
        loss = loss + (settling + 0.1 * slew) * tick
    return loss * 2 / (ticks * (ticks + 1))


def main(args):
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    actor, _ = Pilot.load(args.model)
    record = Record(args.out, args)
    optimizer = torch.optim.Adam(actor.parameters(), lr=args.lr)
    n = 384
    ticks = args.hz // 3
    steps = PHYSICS_HZ // args.hz
    for update in range(1, args.updates + 1):
        if (update - 1) % 6 == 0:
            flight = FlightBatch(n, MEMORY, broad=args.broad)
        else:
            flight.detach()
        loss = flight_loss(actor, flight, steps, ticks, args.approach)
        if args.wall:
            loss = loss + 0.02 * wall_loss(actor.request, MEMORY)
        optimizer.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(actor.parameters(), 0.5)
        optimizer.step()
        if update == args.updates * 4 // 5:
            optimizer.param_groups[0]["lr"] = args.lr * 0.15
        if update % 120 == 0 or update == args.updates:
            actor.export(record.path / f"{update}.bin", args.hz)
            record.write(
                update=update,
                loss=loss.item(),
                decisions=n * ticks * update,
                steps=n * ticks * steps * update,
                error_px=(flight.pose[:, :2].norm(dim=1) * 144).median().item(),
            )


if __name__ == "__main__":
    p = training_parser(seed=19, updates=1200)
    p.add_argument("--model", required=True)
    p.add_argument("--lr", type=positive_float, default=0.001)
    p.add_argument("--hz", type=int, choices=CONTROL_RATES, default=120)
    p.add_argument("--broad", action="store_true")
    p.add_argument("--wall", action="store_true")
    p.add_argument("--approach", action="store_true")
    main(p.parse_args())
