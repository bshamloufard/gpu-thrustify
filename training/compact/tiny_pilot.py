"""The 1 KiB pilot: its network, its integer weights and its JavaScript module."""

from thrustify.pilot import OBSERVATIONS, RecurrentPolicy
from torch import Tensor
from torch.nn.functional import linear

from .encoding import join_rows, render_runtime
from .fixed_point import FixedPoint

WIDTH = 8
PRECISION = FixedPoint(scale=48, low=-128, high=127)
DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


class TinyPilot(RecurrentPolicy):
    def __init__(self):
        super().__init__(OBSERVATIONS, WIDTH)

    def forward(self, observation: Tensor, memory: Tensor) -> tuple[Tensor, Tensor]:
        # Written out, because nn.GRUCell can round differently.
        input_layer, recurrent_layer, _ = self.layers()
        reset_x, keep_x, candidate_x = linear(observation, *input_layer).chunk(3, -1)
        reset_h, keep_h, candidate_h = linear(memory, *recurrent_layer).chunk(3, -1)
        reset = (reset_x + reset_h).sigmoid()
        candidate = (candidate_x + reset * candidate_h).tanh()
        keep = (keep_x + keep_h).sigmoid()
        memory = candidate + keep * (memory - candidate)
        return self.output(memory), memory

    def packed_weights(self) -> bytes:
        weights = PRECISION.integers(join_rows(self.layers()))
        return (weights + 128).byte().numpy().tobytes()


def tiny_module(packed_weights: bytes) -> bytes:
    digits = "".join(encode_weight(byte) for byte in packed_weights)
    return render_runtime("tiny", SCALE=PRECISION.scale, PACKED=digits)


def encode_weight(byte: int) -> str:
    """Weights from -30 to 29 take one digit. Others take two, the first above 59."""
    weight = byte - 128
    if -30 <= weight < 30:
        return DIGITS[weight + 30]
    return DIGITS[60 + byte // 64] + DIGITS[byte % 64]
