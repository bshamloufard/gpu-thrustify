"""Check the shipped Wasm arithmetic against PyTorch's two-bias GRU."""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from training.pilot import Pilot, observe


@torch.no_grad()
def packets(m):
    m.eval()
    torch.set_num_threads(1)
    torch.manual_seed(5571)
    prior = torch.rand(10000, 8)
    prior[::3] = 0
    h = torch.rand(10000, 32) * 2 - 1
    pose = torch.randn(10000, 6)
    x = observe(pose, prior)
    x[::5, :7] *= 8
    u, next_h = m(x, h)
    return pose, torch.cat([x, h], 1), torch.cat([m.throttle(u), next_h], 1)


def parity(model):
    m, _ = Pilot.load(model)
    _, inputs, target = packets(m)
    expected = target.numpy()
    commands = {"wasm": ["node", "tests/parity.mjs", model]}
    report = {}
    if Path(model).read_bytes() == Path("models/pilot.bin").read_bytes():
        build = ["cargo", "build", "--locked", "--release", "--example", "parity"]
        subprocess.run(build, check=True)
        subprocess.run(
            [*build, "--target", "wasm32-unknown-unknown", "--lib"], check=True
        )
        commands["native"] = ["target/release/examples/parity"]
        report["development"] = json.loads(
            subprocess.check_output(["node", "tests/rollout.mjs"])
        )
    for name, command in commands.items():
        raw = subprocess.check_output(command, input=inputs.numpy().tobytes())
        actual = np.frombuffer(raw, dtype="<f4").reshape(-1, 40)
        err = abs(actual - expected)
        report[name] = {
            "samples": len(actual),
            "max_command": float(err[:, :8].max()),
            "max_memory": float(err[:, 8:].max()),
        }
        assert err.max() < 1e-4
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    parity(sys.argv[1])
