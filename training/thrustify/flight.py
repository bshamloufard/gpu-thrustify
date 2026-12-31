"""Batches of random free flights, cut into windows for the gradient."""

from collections.abc import Callable, Iterator
from typing import NamedTuple

import torch
from torch import Tensor

from .dynamics import BASE_INERTIA, JETS, PHYSICS_HZ, Dynamics, advance
from .pilot import Policy

HOVERING_WORLD = 0  # Starts centered, at rest and undamaged.

Decide = Callable[[Tensor, Tensor, Tensor], tuple[Tensor, Tensor]]


class Decision(NamedTuple):
    """A command, the one before it and the pose it led to."""

    pose: Tensor
    command: Tensor
    last_command: Tensor


class FlightBatch:
    def __init__(self, policy: Policy, count: int, hz: int, windows_per_flight: int = 6):
        self.policy = policy
        self.count = count
        self.windows_per_flight = windows_per_flight
        self.window = 0
        self.decisions_per_window = hz // 3
        self.steps_per_decision = PHYSICS_HZ // hz
        self.decisions = 0

    def next_window(self, *, broad: bool) -> bool:
        """Continue without the old gradient, or start new flights and return true."""
        is_new_flight = self.window % self.windows_per_flight == 0
        self.window += 1
        if is_new_flight:
            self.pose = sample_poses(self.count, broad)
            self.dynamics = sample_dynamics(self.count)
            self.last_command = torch.zeros(self.count, JETS)
            self.memory = self.policy.empty_memory(self.count)
        else:
            self.pose = self.pose.detach()
            self.last_command = self.last_command.detach()
            self.memory = self.memory.detach()
        return is_new_flight

    def fly(self, decide: Decide) -> Iterator[Decision]:
        for _ in range(self.decisions_per_window):
            last_command = self.last_command
            command, self.memory = decide(self.pose, last_command, self.memory)
            self.advance(command)
            yield Decision(self.pose, command, last_command)

    def advance(self, command: Tensor) -> None:
        self.pose = advance(self.pose, command, self.dynamics, self.steps_per_decision)
        self.last_command = command
        self.decisions += self.count

    @property
    def steps(self) -> int:
        return self.decisions * self.steps_per_decision


def sample_poses(count: int, broad: bool) -> Tensor:
    spread = torch.rand(count, 1) ** 4
    pose = spread * torch.randn(count, 6) * torch.tensor([0.6, 0.6, 1, 1, 0.4, 1])
    if broad:
        pose[::3] = torch.randn_like(pose[::3]) * torch.tensor([2, 2, 2, 2, 1.6, 5])
    pose[: count // 12] = 0
    return pose


def sample_dynamics(count: int) -> Dynamics:
    gravity = torch.where(torch.rand(count) < 0.35, 5.0, -5.0)
    enabled = torch.ones(count, JETS)
    enabled.scatter_(1, torch.randint(JETS, (count, 1)), 0)
    load = torch.rand(count) * 0.25
    gravity[: count // 4] = -5
    enabled[: count // 3] = 1
    load[: count // 4] = 0
    mass = 1 + load
    load_x = torch.sign(torch.randn(count)) * 0.5
    load_y = (torch.rand(count) - 0.5) / 3
    return Dynamics(
        gravity=gravity,
        enabled=enabled,
        mass=mass,
        offset_x=load_x * load / mass,
        offset_y=load_y * load / mass,
        inertia=BASE_INERTIA + (load_x.square() + load_y.square()) * load / mass,
    )
