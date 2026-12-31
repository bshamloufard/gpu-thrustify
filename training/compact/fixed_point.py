"""Weights as small integers, in training and in the exported files."""

from dataclasses import dataclass

import torch
from thrustify.pilot import Policy
from torch import Tensor


@dataclass(frozen=True)
class FixedPoint:
    scale: int
    low: int
    high: int

    def integers(self, weights: Tensor) -> Tensor:
        return (weights * self.scale).round().clamp(self.low, self.high)


class RoundedPolicy(Policy):
    """Flies on the weights that the policy would export, but trains the exact ones."""

    def __init__(self, policy: Policy, precision: FixedPoint):
        super().__init__(policy.width, policy.memories_per_button)
        self.policy = policy
        self.weights = {}
        for name, weight in policy.named_parameters():
            rounded = precision.integers(weight) / precision.scale
            self.weights[name] = weight + (rounded - weight).detach()

    def forward(self, observation: Tensor, memory: Tensor) -> tuple[Tensor, Tensor]:
        inputs = observation, memory
        return torch.func.functional_call(self.policy, self.weights, inputs)
