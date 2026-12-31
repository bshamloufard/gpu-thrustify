"""Check the actual sub-kilobyte artifacts against independent PyTorch inference."""

import json
import subprocess
import sys
from pathlib import Path

import torch
from torch import Tensor, nn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
from compact.encoding import ZERO_CHARACTER, micro_module, pack_mirror
from compact.policy import MICRO, MIRROR, Design, SharedPilot
from thrustify.dynamics import JETS
from thrustify.pilot import OBSERVATIONS
from thrustify.recurrent_ppo import group_returns

SAMPLES = 1024


@torch.no_grad()
def main() -> None:
    torch.set_num_threads(1)
    check_group_returns()
    pose, last_command = sample_packets()
    commands = run_modules(pose, last_command)
    for name, pilot in {"micro": read_micro(), "mirror": read_mirror()}.items():
        expected = decide_in_sequence(pilot, pose, last_command)
        error = (expected - torch.tensor(commands[name])).abs().max().item()
        print(f"{name} maximum command error {error:.3g}")
        assert error < 1e-4


def check_group_returns() -> None:
    rewards = torch.tensor([[1.0, 1.0], [0.0, 4.0], [1.0, 1.0]])
    # A delayed payoff changes the earlier preference. An all-tied group counts zero.
    expected = torch.tensor([[-1.0, 1.0], [-1.0, 1.0], [0.0, 0.0]])
    torch.testing.assert_close(group_returns(rewards, 2), expected)
    torch.testing.assert_close(group_returns(rewards[:, :1], 2), torch.zeros(3, 1))


def sample_packets() -> tuple[Tensor, Tensor]:
    torch.manual_seed(142)
    pose = torch.randn(SAMPLES, 6) * torch.tensor([3, 2, 3, 3, 2, 6])
    last_command = torch.rand(SAMPLES, JETS)
    pose[::4] *= 0.001
    last_command[::8] = 0
    return pose, last_command


def run_modules(pose: Tensor, last_command: Tensor) -> dict[str, list[list[float]]]:
    packets = json.dumps(list(zip(pose.tolist(), last_command.tolist(), strict=True)))
    commands = subprocess.check_output(["node", "tests/micro.mjs"], input=packets.encode())
    return json.loads(commands)


def read_micro() -> SharedPilot:
    module = Path("models/micro.mjs").read_bytes()
    assert len(module) < 1000
    # The only string literal holds the weights, with each bias after its row.
    literal = module[module.index(b'"') : module.rindex(b'"') + 1]
    integers = torch.tensor([ord(character) - ZERO_CHARACTER for character in json.loads(literal)])
    hidden_size = MICRO.width * (OBSERVATIONS + 1)
    hidden = integers[:hidden_size].view(MICRO.width, -1)
    output = integers[hidden_size:].view(JETS, -1)
    layers = [hidden[:, :-1], hidden[:, -1], output[:, :-1], output[:, -1]]
    pilot = build_pilot(MICRO, torch.cat([layer.flatten() for layer in layers]))
    weights = nn.utils.parameters_to_vector(pilot.parameters())
    assert micro_module(MICRO.precision.integers(weights), MICRO) == module
    return pilot


def read_mirror() -> SharedPilot:
    content = Path("models/mirror.bin").read_bytes()
    assert len(content) < 1000
    integers = torch.frombuffer(bytearray(content[6:]), dtype=torch.int8)
    pilot = build_pilot(MIRROR, integers)
    assert pack_mirror(pilot) == content
    return pilot


def build_pilot(design: Design, integers: Tensor) -> SharedPilot:
    pilot = SharedPilot(design)
    weights = integers / design.precision.scale
    nn.utils.vector_to_parameters(weights, pilot.parameters())
    return pilot


def decide_in_sequence(pilot: SharedPilot, pose: Tensor, last_command: Tensor) -> Tensor:
    memory = pilot.empty_memory(1)
    commands = []
    for i in range(SAMPLES):
        command, memory = pilot.decide(pose[i : i + 1], last_command[i : i + 1], memory)
        commands.append(command)
    return torch.cat(commands)


if __name__ == "__main__":
    main()
