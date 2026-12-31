"""What every policy sees and does, and the packaged recurrent pilot."""

from pathlib import Path

import numpy as np
import torch
from torch import Tensor, nn

from .dynamics import JETS, PHYSICS_HZ, Dynamics, advance

CONTROL_RATES_HZ = (60, 120)
OBSERVATIONS = 15
MEMORY = 32


def observe(pose: Tensor, last_command: Tensor) -> Tensor:
    x, y, vx, vy, angle, spin = pose.unbind(-1)
    motion = torch.stack(
        (
            torch.asinh(-x / 0.02),
            torch.asinh(-y / 0.02),
            torch.asinh(vx / 0.25),
            torch.asinh(vy / 0.25),
            angle.sin(),
            angle.cos(),
            torch.asinh(spin / 2),
        ),
        dim=-1,
    )
    return torch.cat([motion, last_command], -1)


class Policy(nn.Module):
    """A blind actor: observations and memory in, logits and the next memory out."""

    def __init__(self, width: int, memories_per_button: int = 1):
        super().__init__()
        self.width = width
        self.memories_per_button = memories_per_button

    @property
    def parameter_count(self) -> int:
        return sum(parameter.numel() for parameter in self.parameters())

    @staticmethod
    def throttle(logits: Tensor) -> Tensor:
        return (1 + logits.tanh()) * 0.5

    def decide(self, pose: Tensor, last_command: Tensor, memory: Tensor) -> tuple[Tensor, Tensor]:
        logits, memory = self(observe(pose, last_command), memory)
        return self.throttle(logits), memory

    def empty_memory(self, count: int) -> Tensor:
        return torch.zeros(self.memories_per_button * count, self.width)

    def random_memory(self, count: int, scale: float) -> Tensor:
        return torch.randn(self.memories_per_button * count, self.width) * scale

    def initial_state(self, count: int, hz: int) -> tuple[Tensor, Tensor]:
        """The memory and the last command at the start of an episode."""
        return self.empty_memory(count), torch.zeros(count, JETS)


class RecurrentPolicy(Policy):
    def __init__(self, observations: int, width: int):
        super().__init__(width)
        self.cell = nn.GRUCell(observations, width)
        self.output = nn.Linear(width, JETS)

    def forward(self, observation: Tensor, memory: Tensor) -> tuple[Tensor, Tensor]:
        memory = self.cell(observation, memory)
        return self.output(memory), memory

    def layers(self) -> list[tuple[Tensor, Tensor]]:
        cell, output = self.cell, self.output
        return [
            (cell.weight_ih, cell.bias_ih),
            (cell.weight_hh, cell.bias_hh),
            (output.weight, output.bias),
        ]


class Pilot(RecurrentPolicy):
    """The 20 KB pilot. Its file holds cadence, weights and initial state."""

    def __init__(self):
        super().__init__(OBSERVATIONS, MEMORY)

    def initial_state(self, count: int, hz: int) -> tuple[Tensor, Tensor]:
        memory, command = self.equilibrium(hz)
        return memory.expand(count, -1), command.expand(count, -1)

    @torch.no_grad()
    def equilibrium(self, hz: int) -> tuple[Tensor, Tensor]:
        pose, command = torch.zeros(1, 6), torch.zeros(1, JETS)
        memory = self.empty_memory(1)
        nominal = Dynamics.nominal(1)
        for _ in range(4 * hz):
            command, memory = self.decide(pose, command, memory)
            pose = advance(pose, command, nominal, PHYSICS_HZ // hz)
        return memory, command

    @torch.no_grad()
    def export(self, path: str | Path, hz: int) -> None:
        parts = [torch.tensor([float(hz)]), *self.parameters(), *self.equilibrium(hz)]
        checkpoint = torch.cat([part.flatten() for part in parts]).numpy()
        self.validate(checkpoint)
        checkpoint.astype("<f4").tofile(path)

    @classmethod
    def load(cls, path: str | Path) -> tuple["Pilot", int]:
        # Keep the weights behind their header. Their alignment affects CPU rounding.
        checkpoint = np.frombuffer(Path(path).read_bytes(), dtype="<f4").copy()
        pilot = cls()
        pilot.validate(checkpoint)
        weights = torch.from_numpy(checkpoint[1 : -(MEMORY + JETS)])
        nn.utils.vector_to_parameters(weights, pilot.parameters())
        return pilot, int(checkpoint[0])

    def validate(self, checkpoint: np.ndarray) -> None:
        """Apply the rules of Pilot::parse in Rust."""
        if checkpoint.size != 1 + self.parameter_count + MEMORY + JETS:
            raise ValueError("Incorrect pilot checkpoint length")
        if (
            checkpoint[0] not in CONTROL_RATES_HZ
            or not np.isfinite(checkpoint).all()
            or np.abs(checkpoint).max() > 128
        ):
            raise ValueError("Invalid pilot cadence or weights")
        memory, command = checkpoint[-(MEMORY + JETS) : -JETS], checkpoint[-JETS:]
        if np.abs(memory).max() > 1 or command.min() < 0 or command.max() > 1:
            raise ValueError("Invalid initial memory or requests")
