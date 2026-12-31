"""What policies learn from: steering targets, free flight and walls."""

from dataclasses import dataclass

import torch
from torch import Tensor

from .dynamics import ANGLE, JET_WRENCHES, JETS, POSITION, VELOCITY
from .flight import HOVERING_WORLD, Decide, Decision, FlightBatch
from .pilot import Policy

NOMINAL_DECISIONS = 3
WRENCH_WEIGHTS = torch.tensor([1.0, 1.0, 3.0])

POSITION_PENALTY = 1e5
VELOCITY_PENALTY = 400
ANGLE_PENALTY = 2e4
SPIN_PENALTY = 60
POSE_PENALTIES = torch.tensor(
    [
        POSITION_PENALTY,
        POSITION_PENALTY,
        VELOCITY_PENALTY,
        VELOCITY_PENALTY,
        ANGLE_PENALTY,
        SPIN_PENALTY,
    ]
)


def nominal_loss(policy: Policy, examples: int, memory_scale: float = 0.15) -> Tensor:
    """Steer a nominal button home from random poses, commands and memories."""
    pose, target = sample_steering(examples)
    memory = policy.random_memory(examples, memory_scale)
    command = torch.rand(examples, JETS)
    loss = torch.zeros(())
    for _ in range(NOMINAL_DECISIONS):
        command, memory = policy.decide(pose, command, memory)
        error = command @ JET_WRENCHES - target
        loss = loss + (error.square() * WRENCH_WEIGHTS).mean()
        loss = loss + 0.3 * command.square().mean()
    return loss


def sample_steering(count: int) -> tuple[Tensor, Tensor]:
    """Sample poses with the body-frame wrench of a smooth, saturating approach."""
    scale = 10 ** (-3 * torch.rand(count, 1))
    pose = torch.randn(count, 6) * scale * torch.tensor([3, 3, 3, 3, 2, 6])
    x, y, vx, vy, angle, spin = pose.unbind(1)
    sin, cos = angle.sin(), angle.cos()
    ax = 10 * torch.tanh((-4 * x).tanh() * 2.5 - 1.45 * vx)
    ay = 10 * torch.tanh((-4 * y).tanh() * 2.5 - 1.45 * vy) + 5
    torque = 6 * torch.tanh(-3 * sin - 0.34 * spin)
    return pose, torch.stack([ax * cos + ay * sin, ay * cos - ax * sin, torque], 1)


def trajectory_loss(
    flight: FlightBatch, decide: Decide, *, approach: float = 0.0, idle: bool = False
) -> Tensor:
    loss = torch.zeros(())
    for weight, decision in enumerate(flight.fly(decide), start=1):
        cost = settling_cost(decision)
        if idle:
            cost = cost + 4e4 * decision.pose[HOVERING_WORLD, POSITION].square().sum()
        if approach:
            cost = cost + approach * approach_error(decision.pose)
        loss = loss + weight * cost
    decisions = flight.decisions_per_window
    return loss * 2 / (decisions * (decisions + 1))


def settling_cost(decision: Decision) -> Tensor:
    pose, command, last_command = decision
    cost = (pose.square() @ POSE_PENALTIES).log1p().mean()
    return cost + 0.1 * (command - last_command).square().mean()


def approach_error(pose: Tensor) -> Tensor:
    """Compare the velocity with a straight approach that slows down near the center."""
    position = pose[:, POSITION]
    distance = (position.square().sum(1, keepdim=True) + 0.001).sqrt()
    gain = 4.5 / (1 + distance)
    error = pose[:, VELOCITY] + position * gain
    return error.square().sum(1).mean()


def refinement_loss(flight: FlightBatch, decide: Decide, *, approach: bool) -> Tensor:
    """The trajectory loss, summed in the order that produced the packaged pilot."""
    loss = torch.zeros(())
    for weight, (pose, command, last_command) in enumerate(flight.fly(decide), start=1):
        x, y, vx, vy, angle, spin = pose.unbind(1)
        cost = (
            (x.square() + y.square()) * POSITION_PENALTY
            + (vx.square() + vy.square()) * VELOCITY_PENALTY
            + angle.square() * ANGLE_PENALTY
            + spin.square() * SPIN_PENALTY
        )
        if approach:
            distance = (x.square() + y.square() + 0.001).sqrt()
            gain = 4.5 / (distance + 1.0)
            error = (vx + x * gain).square() + (vy + y * gain).square()
            loss = loss + 0.16 * error.mean() * weight
        settling = cost.log1p().mean()
        slew = (command - last_command).square().mean()
        loss = loss + (settling + 0.1 * slew) * weight
    decisions = flight.decisions_per_window
    return loss * 2 / (decisions * (decisions + 1))


@dataclass(frozen=True)
class WallTask:
    count: int
    decisions: int
    speed: float
    tilt: float
    turn_shortest_way: bool


def wall_loss(policy: Policy, task: WallTask) -> Tensor:
    """Learn to unload the contact normal before trying to turn over."""
    pose, normal_x, normal_y = sample_wall_contacts(task)
    target_torque: Tensor | float = 3
    if task.turn_shortest_way:
        target_torque = -3 * pose[:, ANGLE].sin().sign()
    memory = policy.random_memory(task.count, 0.3)
    command = torch.rand(task.count, JETS)
    loss = torch.zeros(())
    for _ in range(task.decisions):
        command, memory = policy.decide(pose, command, memory)
        force_x, force_y, torque = (command @ JET_WRENCHES).unbind(1)
        push = force_x * normal_x + force_y * normal_y
        loss = loss + torch.relu(10 - push).square().mean()
        loss = loss + 0.5 * (torque - target_torque).square().mean()
    return loss / task.decisions


def sample_wall_contacts(task: WallTask) -> tuple[Tensor, Tensor, Tensor]:
    """Sample poses with the wall normal in the body frame."""
    speed, tilt = task.speed, task.tilt
    pose = torch.randn(task.count, 6)
    pose *= torch.tensor([1.0, 1.0, speed, speed, tilt, 1.0])
    pose[:, ANGLE] += torch.pi
    direction = torch.randint(0, 4, (task.count,)) * torch.pi / 2
    normal_x, normal_y = direction.cos(), direction.sin()
    depth = 1 + torch.rand(task.count) * 4
    pose[:, 0] = pose[:, 0] * normal_y - depth * normal_x
    pose[:, 1] = pose[:, 1] * normal_x - depth * normal_y
    sin, cos = pose[:, ANGLE].sin(), pose[:, ANGLE].cos()
    return pose, cos * normal_x + sin * normal_y, cos * normal_y - sin * normal_x
