"""Check the shipped Wasm arithmetic against PyTorch's two-bias GRU."""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch
from torch import Tensor

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
from thrustify.dynamics import JETS
from thrustify.pilot import MEMORY, Pilot, observe

from evaluation.toolchain import cargo_build

SAMPLES = 10_000


def check_parity(model: str) -> None:
    pilot, _ = Pilot.load(model)
    _, inputs, target = packets(pilot)
    programs = {"wasm": ["node", "tests/parity.mjs", model]}
    report = {}
    if Path(model).read_bytes() == Path("models/pilot.bin").read_bytes():
        cargo_build("--example", "parity")
        cargo_build("--example", "parity", "--lib", "--target", "wasm32-unknown-unknown")
        programs["native"] = ["target/release/examples/parity"]
        rollout = subprocess.check_output(["node", "tests/rollout.mjs"])
        report["development"] = json.loads(rollout)
    for name, program in programs.items():
        output = subprocess.check_output(program, input=inputs.numpy().tobytes())
        actual = np.frombuffer(output, dtype="<f4").reshape(-1, JETS + MEMORY)
        error = abs(actual - target.numpy())
        report[name] = {
            "samples": len(actual),
            "max_command": float(error[:, :JETS].max()),
            "max_memory": float(error[:, JETS:].max()),
        }
        assert error.max() < 1e-4
    print(json.dumps(report, indent=2))


@torch.no_grad()
def packets(pilot: Pilot) -> tuple[Tensor, Tensor, Tensor]:
    """Return poses, observations with memories, and commands with next memories."""
    torch.set_num_threads(1)
    torch.manual_seed(5571)
    last_command = torch.rand(SAMPLES, JETS)
    last_command[::3] = 0
    memory = torch.rand(SAMPLES, MEMORY) * 2 - 1
    pose = torch.randn(SAMPLES, 6)
    observation = observe(pose, last_command)
    observation[::5, :7] *= 8
    logits, next_memory = pilot(observation, memory)
    inputs = torch.cat([observation, memory], 1)
    return pose, inputs, torch.cat([pilot.throttle(logits), next_memory], 1)


if __name__ == "__main__":
    check_parity(sys.argv[1])
