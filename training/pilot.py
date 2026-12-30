"""The blind recurrent pilot and its differentiable free-flight simulator."""

from pathlib import Path
from typing import NamedTuple

import numpy as np
import torch
from torch import Tensor, nn

PHYSICS_HZ = 240
CONTROL_RATES = (60, 120)
OBSERVATIONS = 15
MEMORY = 32
JETS = 8
BASE_INERTIA = 5 / 54

# Full-throttle body-frame Fx, Fy and torque at the geometric center.
SIDE = 4 * 3**0.5
ARM = 2 + SIDE / 6
WRENCH = torch.tensor(
    [
        [0, 0, 0, 0, SIDE, -SIDE, SIDE, -SIDE],
        [8, 8, -8, -8, -4, -4, 4, 4],
        [-4, 4, 4, -4, ARM, -ARM, -ARM, ARM],
    ],
    dtype=torch.float32,
)


class Dynamics(NamedTuple):
    gravity: Tensor
    enabled: Tensor
    mass: Tensor
    offset_x: Tensor
    offset_y: Tensor
    inertia: Tensor

    @classmethod
    def nominal(cls, count: int):
        zero = torch.zeros(count)
        return cls(
            zero - 5, torch.ones(count, JETS), zero + 1, zero, zero, zero + BASE_INERTIA
        )


def observe(pose: Tensor, previous: Tensor) -> Tensor:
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
    return torch.cat([motion, previous], -1)


def rotate(x: Tensor, y: Tensor, angle: Tensor) -> tuple[Tensor, Tensor]:
    s, c = angle.sin(), angle.cos()
    return x * c - y * s, x * s + y * c


def advance(pose: Tensor, cmd: Tensor, physics: Dynamics, steps: int) -> Tensor:
    """Convert the visible pose to mass-center coordinates for integration only."""
    gravity, enabled, mass, qx, qy, inertia = physics
    fx, fy, torque = (cmd * enabled @ WRENCH.T).unbind(1)
    alpha = (torque - qx * fy + qy * fx) / inertia
    x, y, vx, vy, angle, spin = pose.unbind(1)
    rx, ry = rotate(qx, qy, angle)
    cx, cy = x + rx, y + ry
    u, v = vx - spin * ry, vy + spin * rx
    for _ in range(steps):
        ax, ay = rotate(fx / mass, fy / mass, angle)
        u = u + ax / PHYSICS_HZ
        v = v + (gravity + ay) / PHYSICS_HZ
        spin = spin + alpha / PHYSICS_HZ
        cx, cy = cx + u / PHYSICS_HZ, cy + v / PHYSICS_HZ
        angle = angle + spin / PHYSICS_HZ
    rx, ry = rotate(qx, qy, angle)
    return torch.stack([cx - rx, cy - ry, u + spin * ry, v - spin * rx, angle, spin], 1)


class Policy(nn.Module):
    """A blind actor returns logits and memory. Only the throttle maps logits to commands."""

    @staticmethod
    def throttle(latent: Tensor) -> Tensor:
        return (1 + latent.tanh()) * 0.5

    def request(
        self, pose: Tensor, prior: Tensor, memory: Tensor
    ) -> tuple[Tensor, Tensor]:
        latent, memory = self(observe(pose, prior), memory)
        return self.throttle(latent), memory


class Pilot(Policy):
    def __init__(self):
        super().__init__()
        self.cell = nn.GRUCell(OBSERVATIONS, MEMORY)
        self.output = nn.Linear(MEMORY, JETS)

    def forward(self, x: Tensor, h: Tensor) -> tuple[Tensor, Tensor]:
        h = self.cell(x, h)
        return self.output(h), h

    def initial_state(self, count: int, hz: int):
        memory, prior = self.equilibrium(hz)
        return memory.expand(count, -1), prior.expand(count, -1)

    @torch.no_grad()
    def equilibrium(self, hz: int = 120) -> tuple[Tensor, Tensor]:
        if hz not in CONTROL_RATES:
            raise ValueError("Unsupported control rate")
        h, cmd = torch.zeros(1, MEMORY), torch.zeros(1, JETS)
        pose = torch.zeros(1, 6)
        nominal = Dynamics.nominal(1)
        for _ in range(4 * hz):
            cmd, h = self.request(pose, cmd, h)
            pose = advance(pose, cmd, nominal, PHYSICS_HZ // hz)
        return h, cmd

    def _check_checkpoint(self, data: np.ndarray) -> None:
        # Match Pilot::parse in Rust, including the exported initial state.
        weights = sum(p.numel() for p in self.parameters())
        if data.size != 1 + weights + MEMORY + JETS:
            raise ValueError("Incorrect pilot checkpoint length")
        if (
            data[0] not in CONTROL_RATES
            or not np.isfinite(data).all()
            or np.abs(data).max() > 128
        ):
            raise ValueError("Invalid pilot cadence or weights")
        memory, prior = data[1 + weights : -JETS], data[-JETS:]
        if np.abs(memory).max() > 1 or prior.min() < 0 or prior.max() > 1:
            raise ValueError("Invalid initial memory or requests")

    @torch.no_grad()
    def export(self, path: str | Path, hz: int) -> None:
        parts = [torch.tensor([float(hz)]), *self.parameters(), *self.equilibrium(hz)]
        data = torch.cat([part.flatten() for part in parts]).numpy()
        self._check_checkpoint(data)
        data.astype("<f4").tofile(path)

    @classmethod
    def load(cls, path: str | Path):
        # Keep the header in the backing array. Changing tensor alignment can
        # change CPU rounding and the final equilibrium memory.
        data = np.frombuffer(Path(path).read_bytes(), dtype="<f4").copy()
        model = cls()
        model._check_checkpoint(data)
        weights = torch.from_numpy(data[1 : -(MEMORY + JETS)])
        nn.utils.vector_to_parameters(weights, model.parameters())
        return model, int(data[0])
