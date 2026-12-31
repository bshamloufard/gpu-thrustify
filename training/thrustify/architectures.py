"""The networks of the architecture diagnostic, and their export to Rust."""

import json
from collections.abc import Callable
from pathlib import Path

import torch
from torch import Tensor, nn

from .dynamics import JETS, Dynamics
from .pilot import MEMORY, OBSERVATIONS, Pilot, Policy, RecurrentPolicy, observe


class FeedforwardPolicy(Policy):
    def __init__(self):
        # An unused memory, drawn so that every network trains on the same examples.
        super().__init__(MEMORY)
        self.network = nn.Sequential(
            nn.Linear(OBSERVATIONS, 49),
            nn.Tanh(),
            nn.Linear(49, 72),
            nn.Tanh(),
            nn.Linear(72, JETS),
        )

    def forward(self, observation: Tensor, memory: Tensor) -> tuple[Tensor, Tensor]:
        return self.network(observation), memory

    def layers(self) -> list[tuple[Tensor, Tensor]]:
        return [(layer.weight, layer.bias) for layer in self.network[::2]]


class InformedPolicy(RecurrentPolicy):
    def __init__(self):
        super().__init__(OBSERVATIONS + 5 + JETS, MEMORY)

    def decide(
        self, pose: Tensor, last_command: Tensor, memory: Tensor, dynamics: Dynamics | None = None
    ) -> tuple[Tensor, Tensor]:
        if dynamics is None:
            dynamics = Dynamics.nominal(len(pose))
        gravity, enabled, mass, offset_x, offset_y, inertia = dynamics
        body = torch.stack([gravity / 5, mass - 1, offset_x, offset_y, inertia], -1)
        observation = torch.cat([observe(pose, last_command), body, enabled], -1)
        logits, memory = self(observation, memory)
        return self.throttle(logits), memory


class NarrowPolicy(RecurrentPolicy):
    def __init__(self):
        super().__init__(OBSERVATIONS, 8)

    def random_memory(self, count: int, scale: float) -> Tensor:
        # Draws as many numbers as the wide networks, to train on the same examples.
        return torch.randn(count, MEMORY)[:, : self.width] * scale


ARCHITECTURES: dict[str, Callable[[], FeedforwardPolicy | RecurrentPolicy]] = {
    "gru32": Pilot,
    "feedforward": FeedforwardPolicy,
    "informed": InformedPolicy,
    "gru8": NarrowPolicy,
}


@torch.no_grad()
def export_network(policy: FeedforwardPolicy | RecurrentPolicy, folder: Path) -> None:
    """Write the raw weights, and the network that tests/ablation.rs reads."""
    weights = nn.utils.parameters_to_vector(policy.parameters()).numpy()
    weights.astype("<f4").tofile(folder / "model.bin")
    first, second, output = [
        {"weight": weight.tolist(), "bias": bias.tolist()} for weight, bias in policy.layers()
    ]
    network = {
        "first": first,
        "second": second,
        "output": output,
        "memory": policy.width if isinstance(policy, RecurrentPolicy) else 0,
        "informed": isinstance(policy, InformedPolicy),
        "probe": hover_commands(policy, decisions=16),
    }
    (folder / "network.json").write_text(json.dumps(network, allow_nan=False))


def hover_commands(policy: Policy, decisions: int) -> list[list[float]]:
    """Commands at a fixed pose, from which Rust checks its own inference."""
    memory, command = policy.empty_memory(1), torch.zeros(1, JETS)
    commands = []
    for _ in range(decisions):
        command, memory = policy.decide(torch.zeros(1, 6), command, memory)
        commands.append(command[0].tolist())
    return commands
