"""Distill an 8-unit GRU, quantize it, and score the actual executable module."""

import argparse
import hashlib
import json
from pathlib import Path

import torch
from benchmark import measure_tiny
from compact.encoding import runtime
from experiment import Record, read_log
from flight import FlightBatch, diagnostic_loss
from pilot import (
    JETS,
    MEMORY,
    OBSERVATIONS,
    PHYSICS_HZ,
    WRENCH,
    Pilot,
    observe,
)
from torch import nn
from torch.nn.functional import linear

HZ = 60
STEPS = PHYSICS_HZ // HZ
WIDTH = 8
PARAMETERS = 3 * WIDTH * (OBSERVATIONS + WIDTH + 2) + JETS * (WIDTH + 1)
WORLDS = 64
TICKS = HZ // 3
IMITATION = 400
QUANTIZE_AFTER = 1200
UPDATES = 1600
SCALE = 48
MODULE = Path("web/tiny.js")


def quantize(weight):
    return (weight * SCALE).round().clamp(-128, 127)


def decide(parameters, x, h):
    wi, wh, bi, bh, wo, bo = parameters
    ir, iz, inn = linear(x, wi, bi).chunk(3, -1)
    hr, hz, hn = linear(h, wh, bh).chunk(3, -1)
    candidate = (inn + (ir + hr).sigmoid() * hn).tanh()
    h = candidate + (iz + hz).sigmoid() * (h - candidate)
    return Pilot.throttle(linear(h, wo, bo)), h


def train(args):
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    teacher, hz = Pilot.load(args.teacher)
    if hz != HZ:
        raise ValueError("distillation requires a 60 Hz teacher")
    teacher.requires_grad_(False)
    record = Record(args.out, args)
    student = nn.ModuleList([nn.GRUCell(OBSERVATIONS, WIDTH), nn.Linear(WIDTH, JETS)])
    optimizer = torch.optim.Adam(student.parameters(), lr=0.008)
    for update in range(1, UPDATES + 1):
        if update == IMITATION + 1:
            optimizer.param_groups[0]["lr"] = 0.003
        if update == QUANTIZE_AFTER + 1:
            optimizer.param_groups[0]["lr"] = 0.0007
        imitation = update <= IMITATION
        params = list(student.parameters())
        if update > QUANTIZE_AFTER:
            params = [p + (quantize(p) / SCALE - p).detach() for p in params]
        if (update - 1) % 5 == 0:
            flight = FlightBatch(WORLDS, WIDTH, broad=True)
            teacher_h = torch.zeros(WORLDS, MEMORY)
        else:
            flight.detach()
        losses = []
        for _ in range(TICKS):
            previous = flight.prior
            x = observe(flight.pose, previous)
            command, flight.memory = decide(params, x, flight.memory)
            if imitation:
                latent, teacher_h = teacher(x, teacher_h)
                target = teacher.throttle(latent)
                delta = command - target
                cost = (delta @ WRENCH.T).square().mean() + delta.square().mean()
                flight.step(target, STEPS)
            else:
                pose = flight.step(command, STEPS)
                cost = diagnostic_loss(pose, command, previous)
            losses.append(cost)
        loss = torch.stack(losses).mean()
        optimizer.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(student.parameters(), 0.5, error_if_nonfinite=True)
        optimizer.step()
        if update % 100 == 0:
            record.write(
                update=update,
                loss=loss.item(),
                teacher=imitation,
                steps=STEPS * update * WORLDS * TICKS,
                decisions=(update + min(update, IMITATION)) * WORLDS * TICKS,
            )
    (record.path / "weights.u8").write_bytes(pack_weights(student))


def pack_weights(student: nn.Module) -> bytes:
    """Append a bias column to each weight matrix, as expected by the JS decoder."""
    wi, wh, bi, bh, wo, bo = student.parameters()
    matrices = [(wi, bi), (wh, bh), (wo, bo)]
    packed = torch.cat([torch.cat([w, b[:, None]], 1).flatten() for w, b in matrices])
    return (quantize(packed) + 128).byte().numpy().tobytes()


# Decode one base64 digit for weights -30..29. The four remaining digits
# introduce a second digit, retaining all 256 int8 values losslessly.
DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def executable(raw: bytes) -> bytes:
    if len(raw) != PARAMETERS:
        raise ValueError(f"expected all {PARAMETERS} parameters")

    def encode(byte):
        q = byte - 128
        if -30 <= q < 30:
            return DIGITS[q + 30]
        return DIGITS[60 + byte // 64] + DIGITS[byte % 64]

    packed = "".join(map(encode, raw))
    return runtime("tiny", SCALE=SCALE, PACKED=packed)


def main(args):
    folder = Path(args.out)
    if args.measure_only:
        folder.mkdir(parents=True)
    else:
        train(args)
        MODULE.write_bytes(executable((folder / "weights.u8").read_bytes()))
    result = measure_tiny(folder, MODULE, PARAMETERS, HZ)
    if not args.measure_only:
        log = read_log(folder)
        result["training"] = {
            "config": log[0],
            "history": log[1:],
            "teacher_sha256": hashlib.sha256(
                Path(args.teacher).read_bytes()
            ).hexdigest(),
        }
    (folder / "tiny.json").write_text(
        json.dumps(result, indent=2, allow_nan=False) + "\n"
    )
    print(folder / "tiny.json")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--teacher", default="models/incumbent.bin")
    p.add_argument("--out", required=True)
    p.add_argument("--seed", type=int, default=37)
    p.add_argument("--measure-only", action="store_true")
    main(p.parse_args())
