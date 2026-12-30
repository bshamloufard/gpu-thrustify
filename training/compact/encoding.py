"""Calibrate nominal hover and pack the compact controllers."""

import json
from pathlib import Path
from string import Template

import torch
from pilot import JETS, OBSERVATIONS, Dynamics, Policy, advance, observe
from torch import nn

from .policy import HZ, STEPS, Recipe, SharedPilot


def runtime(name: str, **values) -> bytes:
    template = Path(__file__).with_name(f"{name}-runtime.js.in").read_text()
    script = "".join(
        line.strip()
        for line in template.splitlines()
        if not line.lstrip().startswith("//")
    )
    return Template(script).substitute(values).encode("ascii")


@torch.no_grad()
def calibrate(weights, recipe: Recipe):
    """Choose at most one single-step weight change using only two seconds of nominal hover."""
    step = torch.eye(weights.numel())
    variants = torch.cat([weights[None], weights + step, weights - step])
    variants = variants.clamp(-recipe.limit, recipe.limit) / recipe.scale
    n = len(variants)
    width = recipe.width
    wi, bi, wo, bo = variants.split(
        [width * OBSERVATIONS, width, width * JETS, JETS], dim=1
    )
    wi = wi.reshape(n, width, OBSERVATIONS)
    wo = wo.reshape(n, JETS, width)
    physics = Dynamics.nominal(n)
    pose = torch.zeros(n, 6)
    prior = torch.zeros(n, JETS)
    peak = torch.zeros(n)
    for _ in range(2 * HZ):
        # At rest both reflected inputs coincide. Average adjacent jets in each pair.
        x = observe(pose, prior)
        hidden = (wi.bmm(x.unsqueeze(2)).squeeze(2) + bi).tanh()
        logits = wo.bmm(hidden.unsqueeze(2)).squeeze(2) + bo
        prior = Policy.throttle(logits.reshape(n, 4, 2).mean(2)).repeat_interleave(
            2, dim=1
        )
        pose = advance(pose, prior, physics, STEPS)
        peak = torch.maximum(peak, pose[:, :2].norm(dim=1))
    return recipe.integers(variants[peak.argmin()])


def executable(weights, recipe: Recipe) -> bytes:
    first = recipe.width * OBSERVATIONS
    wi, bi, wo, bo = weights.split([first, recipe.width, JETS * recipe.width, JETS])
    rows = []
    for w, b in [(wi, bi), (wo, bo)]:
        rows.extend(torch.column_stack((w.reshape(len(b), -1), b)).flatten().tolist())
    packed = "".join(chr(79 + int(n)) for n in rows)
    return runtime(
        "micro", WIDTH=recipe.width, SCALE=recipe.scale, WEIGHTS=json.dumps(packed)
    )


def export(actor: SharedPilot) -> bytes:
    recipe = actor.recipe
    weights = recipe.integers(
        nn.utils.parameters_to_vector(actor.parameters()).detach()
    )
    if recipe.recurrent:
        header = b"MG" + bytes((1, HZ, recipe.width, recipe.scale))
        return header + weights.to(torch.int8).numpy().tobytes()
    return executable(calibrate(weights, recipe), recipe)
