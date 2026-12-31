"""Differentiable free flight, step for step like the Rust simulator."""

from typing import NamedTuple

import torch
from torch import Tensor

PHYSICS_HZ = 240
JETS = 8
PX_PER_UNIT = 144
BASE_INERTIA = 5 / 54

# A pose is a row of x, y, vx, vy, angle and spin at the visible center.
POSITION = slice(0, 2)
VELOCITY = slice(2, 4)
ANGLE = 4

# Force x, force y and torque of every jet at full throttle, in the body frame.
SIDE_FORCE = 4 * 3**0.5
SIDE_TORQUE = 2 + SIDE_FORCE / 6
JET_WRENCHES = torch.tensor(
    [
        [0, 0, 0, 0, SIDE_FORCE, -SIDE_FORCE, SIDE_FORCE, -SIDE_FORCE],
        [8, 8, -8, -8, -4, -4, 4, 4],
        [-4, 4, 4, -4, SIDE_TORQUE, -SIDE_TORQUE, -SIDE_TORQUE, SIDE_TORQUE],
    ],
    dtype=torch.float32,
).T


class Dynamics(NamedTuple):
    gravity: Tensor
    enabled: Tensor
    mass: Tensor
    offset_x: Tensor
    offset_y: Tensor
    inertia: Tensor

    @classmethod
    def nominal(cls, count: int) -> "Dynamics":
        zero = torch.zeros(count)
        return cls(
            gravity=zero - 5,
            enabled=torch.ones(count, JETS),
            mass=zero + 1,
            offset_x=zero,
            offset_y=zero,
            inertia=zero + BASE_INERTIA,
        )


def advance(pose: Tensor, command: Tensor, dynamics: Dynamics, steps: int) -> Tensor:
    """Integrate at the center of mass, which a load shifts off the visible center."""
    gravity, enabled, mass, offset_x, offset_y, inertia = dynamics
    force_x, force_y, torque = (command * enabled @ JET_WRENCHES).unbind(1)
    spin_rate = (torque - offset_x * force_y + offset_y * force_x) / inertia
    x, y, vx, vy, angle, spin = pose.unbind(1)
    arm_x, arm_y = rotate(offset_x, offset_y, angle)
    x, y = x + arm_x, y + arm_y
    vx, vy = vx - spin * arm_y, vy + spin * arm_x
    for _ in range(steps):
        ax, ay = rotate(force_x / mass, force_y / mass, angle)
        vx = vx + ax / PHYSICS_HZ
        vy = vy + (gravity + ay) / PHYSICS_HZ
        spin = spin + spin_rate / PHYSICS_HZ
        x, y = x + vx / PHYSICS_HZ, y + vy / PHYSICS_HZ
        angle = angle + spin / PHYSICS_HZ
    arm_x, arm_y = rotate(offset_x, offset_y, angle)
    x, y = x - arm_x, y - arm_y
    vx, vy = vx + spin * arm_y, vy - spin * arm_x
    return torch.stack([x, y, vx, vy, angle, spin], 1)


def rotate(x: Tensor, y: Tensor, angle: Tensor) -> tuple[Tensor, Tensor]:
    sin, cos = angle.sin(), angle.cos()
    return x * cos - y * sin, x * sin + y * cos
