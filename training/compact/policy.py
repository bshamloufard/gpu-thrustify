"""One set of parameters for both reflected views of the button."""

from dataclasses import dataclass

import torch
from pilot import JETS, OBSERVATIONS, PHYSICS_HZ, Policy, observe
from torch import nn

HZ = 60
STEPS = PHYSICS_HZ // HZ
REFLECT = torch.tensor([0, 1, 2, 3, 4, 5, 6, 8, 7, 10, 9, 12, 11, 14, 13])
SIGNS = torch.tensor([-1, 1, -1, 1, -1, 1, -1] + [1] * JETS, dtype=torch.float32)
PAIRS = REFLECT[7:] - 7


@dataclass(frozen=True)
class Recipe:
    width: int
    scale: int
    limit: int
    base: int
    refinement: int
    refinement_schedule: int
    rate: float
    wall: float
    recurrent: bool

    def integers(self, weights):
        return (weights * self.scale).round().clamp(-self.limit, self.limit)


RECIPES = {
    "micro": Recipe(
        width=22,
        scale=16,
        limit=46,
        base=1800,
        refinement=600,
        refinement_schedule=900,
        rate=0.0007,
        wall=0.008,
        recurrent=False,
    ),
    "mirror": Recipe(
        width=10,
        scale=48,
        limit=127,
        base=1350,
        refinement=750,
        refinement_schedule=750,
        rate=0.00055,
        wall=0.004,
        recurrent=True,
    ),
}


class SharedPilot(Policy):
    def __init__(self, recipe: Recipe):
        super().__init__()
        self.recipe = recipe
        layer = nn.GRUCell if recipe.recurrent else nn.Linear
        self.layer = layer(OBSERVATIONS, recipe.width)
        self.head = nn.Linear(recipe.width, JETS)

    def initial_state(self, count: int, hz: int):
        return torch.zeros(2 * count, self.recipe.width), torch.zeros(count, JETS)

    def forward(self, x, state):
        views = torch.cat((x, x.index_select(1, REFLECT) * SIGNS))
        if self.recipe.recurrent:
            state = self.layer(views, state)
        else:
            state = self.layer(views).tanh()
        left, right = self.head(state).chunk(2)
        logits = (left + right.index_select(1, PAIRS)) * 0.5
        return logits, state

    def quantized(self):
        # One rounded copy for the entire rollout, with straight-through gradients.
        params = {}
        for name, weight in self.named_parameters():
            rounded = self.recipe.integers(weight) / self.recipe.scale
            params[name] = weight + (rounded - weight).detach()

        def request(pose, previous, state):
            inputs = observe(pose, previous)
            logits, memory = torch.func.functional_call(self, params, (inputs, state))
            return self.throttle(logits), memory

        return request
