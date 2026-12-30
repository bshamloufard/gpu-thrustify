"""Run as python tests/gpu.py path/to/pilot.bin after npm ci."""

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import torch
from browser import chromium, serve
from parity import packets

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from training.pilot import BASE_INERTIA, JETS, OBSERVATIONS, Dynamics, Pilot, advance


@torch.no_grad()
def torch_fixtures(model_path: Path, directory: Path):
    model, _ = Pilot.load(model_path)
    pose, inputs, target = packets(model)
    inputs.numpy().tofile(directory / "packets.bin")
    target.numpy().tofile(directory / "expected.bin")
    prior = inputs[:, OBSERVATIONS - JETS : OBSERVATIONS]
    state = inputs[:, OBSERVATIONS:]
    # Keep all bodies clear of the walls through the first integration interval.
    rows = len(inputs)
    pose[:, 0:2].clamp_(-2, 2)
    gravity = torch.randint(0, 2, (rows,)).float() * 10 - 5
    mask = torch.randint(0, 1 << JETS, (rows,))
    enabled = ((mask[:, None] >> torch.arange(JETS)) & 1) == 0
    extra = torch.rand(rows) / 4
    mass = 1 + extra
    lx = torch.rand(rows) - 0.5
    ly = (torch.rand(rows) - 0.5) / 3
    qx, qy = lx * extra / mass, ly * extra / mass
    inertia = BASE_INERTIA + extra * (lx**2 + ly**2) - mass * (qx**2 + qy**2)
    dynamics = Dynamics(gravity, enabled, mass, qx, qy, inertia)
    command, _ = model.request(pose, prior, state)
    after = advance(pose, command, dynamics, 1)
    torch.cat(
        (pose, torch.stack((gravity, mask, extra, lx, ly), 1), after[:, :2]), 1
    ).numpy().tofile(directory / "steps.bin")


def native_fixtures(model_path: Path, directory: Path):
    """Generate whole throws with the same scalar Rust core used by replay."""

    subprocess.run(["cargo", "build", "--locked", "--release", "--lib"], check=True)
    fixture = directory / "reference"
    subprocess.run(
        [
            "rustc",
            "--edition=2021",
            "tests/gpu/reference.rs",
            "-L",
            "dependency=target/release/deps",
            "--extern",
            "thrustify=target/release/libthrustify.rlib",
            "-o",
            fixture,
        ],
        check=True,
    )
    with (directory / "throws.bin").open("wb") as out:
        subprocess.run([fixture, model_path], stdout=out, check=True)


def build_browser_test(model_path: Path, directory: Path):
    model_id = hashlib.sha256(model_path.read_bytes()).hexdigest()[:16]
    shutil.copy(model_path, directory / "weights.bin")
    for shader in Path("web/gpu").glob("*.wgsl"):
        shutil.copy(shader, directory)
    subprocess.run(
        [
            "node_modules/.bin/esbuild",
            "web/gpu/index.ts",
            f"--define:MODEL_ID={json.dumps(model_id)}",
            "--format=esm",
            "--bundle",
            f"--outfile={directory}/gpu.js",
        ],
        check=True,
    )
    (directory / "index.html").write_text(
        '<link rel="icon" href="data:,"><canvas width="800" height="450"></canvas>'
    )


def verify(directory: Path):
    flags = (
        "--enable-unsafe-webgpu",
        "--enable-features=Vulkan",
        "--use-angle=swiftshader",
        "--use-vulkan=swiftshader",
        "--enable-unsafe-swiftshader",
    )
    with serve(directory) as url, chromium(*flags) as browser:
        page = browser.new_page()
        page.on("console", lambda msg: print(msg.text, file=sys.stderr))
        page.goto(url)
        summary = page.evaluate(Path("tests/gpu.js").read_text())
        summary["chromium"] = browser.version
        return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        directory = Path(tmp)
        torch_fixtures(args.pilot, directory)
        native_fixtures(args.pilot, directory)
        build_browser_test(args.pilot, directory)
        result = verify(directory)
    result["pilot_sha256"] = hashlib.sha256(args.pilot.read_bytes()).hexdigest()
    result["torch"] = torch.__version__
    print(json.dumps(result, indent=2))
    assert result["throws"] == 48
    assert result["count"] == result["steps"] == 10_000
    assert result["maxCommandError"] < 0.0001
    assert result["maxMemoryError"] < 0.0001
    assert result["maxPositionError"] < 0.00001
    assert result["disputed"] == []
