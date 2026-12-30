"""Fit a nominal inverse dynamics objective on random synthetic states."""

import torch
from experiment import Record, training_parser
from pilot import JETS, MEMORY, WRENCH, Pilot

REPEATS = 3
EXAMPLES = 512
WEIGHTS = torch.tensor([1.0, 1.0, 3.0])


def sample(n):
    scale = 10 ** (-3 * torch.rand(n, 1))
    pose = torch.randn(n, 6) * scale * torch.tensor([3, 3, 3, 3, 2, 6])
    x, y, vx, vy, a, w = pose.unbind(1)
    # Smooth, saturating acceleration targets in world coordinates.
    ax = 10 * torch.tanh((-4 * x).tanh() * 2.5 - 1.45 * vx)
    ay = 10 * torch.tanh((-4 * y).tanh() * 2.5 - 1.45 * vy) + 5
    torque = 6 * torch.tanh(-3 * a.sin() - 0.34 * w)
    target = torch.stack(
        [ax * a.cos() + ay * a.sin(), ay * a.cos() - ax * a.sin(), torque], 1
    )
    return pose, target


def nominal_step(
    optimizer, request, examples: int, width: int = MEMORY, *, mirrored: bool = False
) -> torch.Tensor:
    pose, target = sample(examples)
    if mirrored:
        memory = torch.randn(2 * examples, width) * 0.12
    else:
        # Draw the same number of samples for each arm of the width comparison.
        memory = torch.randn(examples, MEMORY)[:, :width] * 0.15
    prior = torch.rand(examples, JETS)
    loss = 0.0
    for _ in range(REPEATS):
        prior, memory = request(pose, prior, memory)
        error = prior @ WRENCH.T - target
        loss = loss + (error.square() * WEIGHTS).mean() + 0.3 * prior.square().mean()
    optimizer.zero_grad()
    loss.backward()
    optimizer.step()
    return loss


def main(args):
    torch.manual_seed(args.seed)
    torch.set_num_threads(1)
    actor = Pilot()
    record = Record(args.out, args)
    optim = torch.optim.Adam(actor.parameters(), lr=0.004)
    for i in range(1, args.updates + 1):
        loss = nominal_step(optim, actor.request, EXAMPLES)
        if i % 500 == 0 or i == args.updates:
            actor.export(record.path / f"{i}.bin", 120)
            record.write(
                updates=i,
                examples=i * EXAMPLES,
                decisions=i * EXAMPLES * REPEATS,
                loss=loss.item(),
            )
        if i == args.updates * 4 // 5:
            optim.param_groups[0]["lr"] = 0.0006


if __name__ == "__main__":
    main(training_parser(seed=17, updates=3000).parse_args())
