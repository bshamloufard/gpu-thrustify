"""One descent step, shared by every training stage."""

import math
from collections.abc import Iterable

import torch
from torch import Tensor, nn


class ClippingAdam(torch.optim.Adam):
    def __init__(self, parameters: Iterable[nn.Parameter], lr: float, max_norm: float = math.inf):
        super().__init__(parameters, lr=lr)
        self.max_norm = max_norm

    def minimize(self, loss: Tensor) -> None:
        self.zero_grad()
        loss.backward()
        for group in self.param_groups:
            nn.utils.clip_grad_norm_(group["params"], self.max_norm, error_if_nonfinite=True)
        self.step()

    def set_learning_rate(self, lr: float) -> None:
        self.param_groups[0]["lr"] = lr
