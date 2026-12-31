"""One network that flies the button and its mirror image."""

from dataclasses import dataclass

import torch
from thrustify.dynamics import JETS
from thrustify.pilot import OBSERVATIONS, Policy
from torch import Tensor, nn

from .fixed_point import FixedPoint

CONTROL_HZ = 60
MIRRORED_JETS = torch.tensor([1, 0, 3, 2, 5, 4, 7, 6])
MIRRORED_COLUMNS = torch.cat([torch.arange(7), 7 + MIRRORED_JETS])
MIRRORED_SIGNS = torch.tensor([-1.0, 1, -1, 1, -1, 1, -1] + [1] * JETS)


@dataclass(frozen=True)
class Design:
    width: int
    recurrent: bool
    precision: FixedPoint


MICRO = Design(width=22, recurrent=False, precision=FixedPoint(scale=16, low=-46, high=46))
MIRROR = Design(width=10, recurrent=True, precision=FixedPoint(scale=48, low=-127, high=127))


class SharedPilot(Policy):
    def __init__(self, design: Design):
        super().__init__(design.width, memories_per_button=2)
        self.design = design
        layer = nn.GRUCell if design.recurrent else nn.Linear
        self.layer = layer(OBSERVATIONS, design.width)
        self.head = nn.Linear(design.width, JETS)

    def forward(self, observation: Tensor, memory: Tensor) -> tuple[Tensor, Tensor]:
        mirrored = observation.index_select(1, MIRRORED_COLUMNS) * MIRRORED_SIGNS
        views = torch.cat((observation, mirrored))
        if self.design.recurrent:
            memory = self.layer(views, memory)
        else:
            memory = self.layer(views).tanh()
        logits, mirrored_logits = self.head(memory).chunk(2)
        return (logits + mirrored_logits.index_select(1, MIRRORED_JETS)) * 0.5, memory
