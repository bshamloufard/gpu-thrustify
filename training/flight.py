"""Synthetic free-flight batches and auxiliary objectives shared across pilots."""

import torch
from pilot import BASE_INERTIA, JETS, WRENCH, Dynamics, advance

POSITION, VELOCITY, ANGLE, SPIN = 1e5, 400, 2e4, 60
POSE_PENALTIES = torch.tensor([POSITION, POSITION, VELOCITY, VELOCITY, ANGLE, SPIN])


def sample_worlds(n: int, broad: bool) -> tuple[torch.Tensor, Dynamics]:
    # Narrow and broad releases, with a quarter of worlds always nominal.
    scale = torch.rand(n, 1) ** 4
    pose = scale * torch.randn(n, 6) * torch.tensor([0.6, 0.6, 1, 1, 0.4, 1])
    if broad:
        pose[::3] = torch.randn_like(pose[::3]) * torch.tensor([2, 2, 2, 2, 1.6, 5])
    gravity = torch.where(torch.rand(n) < 0.35, 5.0, -5.0)
    enabled = torch.ones(n, JETS)
    enabled.scatter_(1, torch.randint(JETS, (n, 1)), 0)
    added = torch.rand(n) * 0.25
    gravity[: n // 4] = -5
    enabled[: n // 3] = 1
    added[: n // 4] = 0
    mass = 1 + added
    dx = torch.sign(torch.randn(n)) * 0.5
    dy = (torch.rand(n) - 0.5) / 3
    qx, qy = dx * added / mass, dy * added / mass
    inertia = BASE_INERTIA + (dx.square() + dy.square()) * added / mass
    pose[: n // 12] = 0
    return pose, Dynamics(gravity, enabled, mass, qx, qy, inertia)


class FlightBatch:
    """A group of free flights continued across truncated gradient windows."""

    def __init__(self, count: int, width: int, *, broad: bool, mirrored: bool = False):
        self.pose, self.dynamics = sample_worlds(count, broad)
        self.prior = torch.zeros(count, JETS)
        self.memory = torch.zeros(2 * count if mirrored else count, width)

    def detach(self):
        self.pose = self.pose.detach()
        self.prior = self.prior.detach()
        self.memory = self.memory.detach()

    def step(self, command: torch.Tensor, steps: int):
        self.pose = advance(self.pose, command, self.dynamics, steps)
        self.prior = command
        return self.pose

    def trajectory_loss(self, request, ticks, steps, *, approach=0.0, idle=False):
        loss = 0.0
        for tick in range(1, ticks + 1):
            prior = self.prior
            command, self.memory = request(self.pose, prior, self.memory)
            pose = self.step(command, steps)
            cost = diagnostic_loss(pose, command, prior)
            if idle:
                cost = cost + 4e4 * pose[0, :2].square().sum()
            if approach:
                position = pose[:, :2]
                distance = (position.square().sum(1, keepdim=True) + 0.001).sqrt()
                gain = 4.5 / (1 + distance)
                error = pose[:, 2:4] + position * gain
                cost = cost + approach * error.square().sum(1).mean()
            loss = loss + tick * cost
        return loss * 2 / (ticks * (ticks + 1))


def diagnostic_loss(pose, command, prior):
    """Research pilots use a dot product. Refinement preserves grouped sums."""
    cost = (pose.square() @ POSE_PENALTIES).log1p().mean()
    return cost + 0.1 * (command - prior).square().mean()


def wall_loss(request, width: int, *, mirrored: bool = False):
    """Learn to unload the contact normal before trying to turn over."""
    if mirrored:
        n, repeats, speed, tilt = 128, 4, 0.3, 0.42
    else:
        n, repeats, speed, tilt = 256, 5, 0.25, 0.32
    pose = torch.randn(n, 6) * torch.tensor([1.0, 1.0, speed, speed, tilt, 1.0])
    pose[:, 4] += torch.pi
    normal = torch.randint(0, 4, (n,)) * torch.pi / 2
    nx, ny = normal.cos(), normal.sin()
    depth = 1 + torch.rand(n) * 4
    pose[:, 0] = pose[:, 0] * ny - depth * nx
    pose[:, 1] = pose[:, 1] * nx - depth * ny
    angle = pose[:, 4]
    target_torque = -3 * angle.sin().sign() if mirrored else 3
    memory = torch.randn(2 * n if mirrored else n, width) * 0.3
    cmd = torch.rand(n, JETS)
    loss = 0
    for _ in range(repeats):
        cmd, memory = request(pose, cmd, memory)
        fx, fy, torque = (cmd @ WRENCH.T).unbind(1)
        along = fx * (angle.cos() * nx + angle.sin() * ny) + fy * (
            -angle.sin() * nx + angle.cos() * ny
        )
        loss = (
            loss
            + torch.relu(10 - along).square().mean()
            + 0.5 * (torque - target_torque).square().mean()
        )
    return loss / repeats
