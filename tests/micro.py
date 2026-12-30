"""Check the actual sub-kilobyte artifacts against independent PyTorch inference."""

import json
import subprocess
import sys
from pathlib import Path

import torch
from torch import nn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
from compact.encoding import executable, export
from compact.policy import RECIPES, SharedPilot
from ppo import group_returns


def load(name):
    recipe = RECIPES[name]
    actor = SharedPilot(recipe)
    if recipe.recurrent:
        payload = Path("models/mirror.bin").read_bytes()
        weights = torch.frombuffer(bytearray(payload[6:]), dtype=torch.int8)
        nn.utils.vector_to_parameters(
            weights.float() / recipe.scale, actor.parameters()
        )
        assert export(actor) == payload
    else:
        payload = Path("models/micro.mjs").read_bytes()
        # The weight string is the module's only literal string.
        packed = json.loads(payload[payload.index(b'"') : payload.rindex(b'"') + 1])
        weights = torch.tensor([ord(c) - 79 for c in packed])
        for layer in (actor.layer, actor.head):
            size = layer.out_features * (layer.in_features + 1)
            rows = weights[:size].view(layer.out_features, -1) / recipe.scale
            layer.weight.copy_(rows[:, :-1])
            layer.bias.copy_(rows[:, -1])
            weights = weights[size:]
        parameters = nn.utils.parameters_to_vector(actor.parameters())
        assert executable(recipe.integers(parameters), recipe) == payload
    assert len(payload) < 1000
    return actor


def check_group_returns():
    rewards = torch.tensor([[1.0, 1.0], [0.0, 4.0], [1.0, 1.0]])
    # A delayed payoff changes the earlier preference. An all-tied group contributes zero.
    expected = torch.tensor([[-1.0, 1.0], [-1.0, 1.0], [0.0, 0.0]])
    torch.testing.assert_close(group_returns(rewards, 2), expected)
    torch.testing.assert_close(group_returns(rewards[:, :1], 2), torch.zeros(3, 1))


@torch.no_grad()
def check():
    torch.set_num_threads(1)
    check_group_returns()
    torch.manual_seed(142)
    pose = torch.randn(1024, 6) * torch.tensor([3, 2, 3, 3, 2, 6])
    prior = torch.rand(1024, 8)
    pose[::4] *= 0.001
    prior[::8] = 0
    packets = list(zip(pose.tolist(), prior.tolist(), strict=True))
    raw = subprocess.check_output(
        ["node", "tests/micro.mjs"], input=json.dumps(packets), text=True
    )
    results = json.loads(raw)
    for name, recipe in RECIPES.items():
        actor = load(name)
        state = torch.zeros(2, recipe.width)
        expected = []
        for x, p in zip(pose, prior, strict=True):
            command, state = actor.request(x[None], p[None], state)
            expected.append(command)
        error = (torch.cat(expected) - torch.tensor(results[name])).abs().max().item()
        print(f"{name} maximum command error {error:.3g}")
        assert error < 1e-4


if __name__ == "__main__":
    check()
