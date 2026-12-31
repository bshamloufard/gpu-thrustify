"""Pack compact pilots into JavaScript modules and binary files."""

import json
from pathlib import Path
from string import Template

import torch
from thrustify.dynamics import JETS, PHYSICS_HZ, POSITION, Dynamics, advance
from thrustify.pilot import OBSERVATIONS, Policy, observe
from torch import Tensor, nn

from .policy import CONTROL_HZ, Design, SharedPilot

ZERO_CHARACTER = 79  # Weights from -46 to 46 stay printable ASCII.


def pack_mirror(pilot: SharedPilot) -> bytes:
    design = pilot.design
    header = b"MG" + bytes((1, CONTROL_HZ, design.width, design.precision.scale))
    return header + integer_weights(pilot).to(torch.int8).numpy().tobytes()


def pack_micro(pilot: SharedPilot) -> bytes:
    weights = calibrate(integer_weights(pilot), pilot.design)
    return micro_module(weights, pilot.design)


def integer_weights(pilot: SharedPilot) -> Tensor:
    parameters = nn.utils.parameters_to_vector(pilot.parameters()).detach()
    return pilot.design.precision.integers(parameters)


@torch.no_grad()
def calibrate(weights: Tensor, design: Design) -> Tensor:
    """Change at most one weight by one step, to hover with the least drift."""
    precision = design.precision
    step = torch.eye(weights.numel())
    variants = torch.cat([weights[None], weights + step, weights - step])
    variants = variants.clamp(precision.low, precision.high) / precision.scale
    drift = hover_drift(variants, design.width)
    return precision.integers(variants[drift.argmin()])


def hover_drift(variants: Tensor, width: int) -> Tensor:
    """The peak drift in two seconds of nominal hover, for each row of weights."""
    count = len(variants)
    hidden, hidden_bias, output, output_bias = split_layers(variants, width)
    hidden = hidden.reshape(count, width, OBSERVATIONS)
    output = output.reshape(count, JETS, width)
    nominal = Dynamics.nominal(count)
    pose = torch.zeros(count, 6)
    command = torch.zeros(count, JETS)
    drift = torch.zeros(count)
    for _ in range(2 * CONTROL_HZ):
        observation = observe(pose, command).unsqueeze(2)
        units = (hidden.bmm(observation).squeeze(2) + hidden_bias).tanh()
        logits = output.bmm(units.unsqueeze(2)).squeeze(2) + output_bias
        # An upright button is its own mirror image, which averages the jets of a pair.
        pairs = Policy.throttle(logits.reshape(count, 4, 2).mean(2))
        command = pairs.repeat_interleave(2, dim=1)
        pose = advance(pose, command, nominal, PHYSICS_HZ // CONTROL_HZ)
        drift = torch.maximum(drift, pose[:, POSITION].norm(dim=1))
    return drift


def micro_module(weights: Tensor, design: Design) -> bytes:
    hidden, hidden_bias, output, output_bias = split_layers(weights, design.width)
    rows = join_rows([(hidden, hidden_bias), (output, output_bias)])
    characters = "".join(chr(ZERO_CHARACTER + int(weight)) for weight in rows.tolist())
    return render_runtime(
        "micro",
        WIDTH=design.width,
        SCALE=design.precision.scale,
        ZERO=ZERO_CHARACTER,
        WEIGHTS=json.dumps(characters),
    )


def split_layers(weights: Tensor, width: int) -> tuple[Tensor, ...]:
    return weights.split([width * OBSERVATIONS, width, JETS * width, JETS], dim=-1)


def join_rows(layers: list[tuple[Tensor, Tensor]]) -> Tensor:
    """Flatten layers row by row, with the bias at the end of its row."""
    rows = []
    for weights, bias in layers:
        matrix = weights.reshape(len(bias), -1)
        rows.append(torch.column_stack((matrix, bias)).flatten())
    return torch.cat(rows)


def render_runtime(name: str, **values: object) -> bytes:
    template = Path(__file__).with_name(f"{name}-runtime.js.in").read_text()
    lines = [line.strip() for line in template.splitlines()]
    script = "".join(line for line in lines if not line.startswith("//"))
    return Template(script).substitute(values).encode("ascii")
