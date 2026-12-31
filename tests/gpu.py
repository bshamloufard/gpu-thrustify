"""Compare the WebGPU crowd with PyTorch and native Rust in headless Chromium."""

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

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
from thrustify.dynamics import BASE_INERTIA, JETS, Dynamics, advance
from thrustify.pilot import OBSERVATIONS, Pilot

from evaluation.toolchain import cargo_build

SOFTWARE_WEBGPU = (
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan",
    "--use-angle=swiftshader",
    "--use-vulkan=swiftshader",
    "--enable-unsafe-swiftshader",
)
PAGE = '<link rel="icon" href="data:,"><canvas width="800" height="450"></canvas>'


@torch.no_grad()
def write_torch_fixtures(model_path: Path, directory: Path) -> None:
    pilot, _ = Pilot.load(model_path)
    pose, inputs, expected = packets(pilot)
    inputs.numpy().tofile(directory / "packets.bin")
    expected.numpy().tofile(directory / "expected.bin")

    # Keep every button clear of the walls.
    pose[:, :2].clamp_(-2, 2)
    last_command = inputs[:, OBSERVATIONS - JETS : OBSERVATIONS]
    memory = inputs[:, OBSERVATIONS:]
    command, _ = pilot.decide(pose, last_command, memory)
    conditions, dynamics = random_conditions(len(pose))
    after = advance(pose, command, dynamics, 1)
    steps = torch.cat((pose, conditions, after[:, :2]), 1)
    steps.numpy().tofile(directory / "steps.bin")


def random_conditions(count: int) -> tuple[torch.Tensor, Dynamics]:
    gravity = torch.randint(0, 2, (count,)).float() * 10 - 5
    broken = torch.randint(0, 1 << JETS, (count,))
    load = torch.rand(count) / 4
    load_x = torch.rand(count) - 0.5
    load_y = (torch.rand(count) - 0.5) / 3
    conditions = torch.stack((gravity, broken, load, load_x, load_y), 1)

    enabled = ((broken[:, None] >> torch.arange(JETS)) & 1) == 0
    mass = 1 + load
    offset_x, offset_y = load_x * load / mass, load_y * load / mass
    inertia = BASE_INERTIA + load * (load_x**2 + load_y**2) - mass * (offset_x**2 + offset_y**2)
    return conditions, Dynamics(gravity, enabled, mass, offset_x, offset_y, inertia)


def write_native_fixtures(model_path: Path, directory: Path) -> None:
    cargo_build("--lib")
    reference = directory / "reference"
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
            reference,
        ],
        check=True,
    )
    with (directory / "throws.bin").open("wb") as throws:
        subprocess.run([reference, model_path], stdout=throws, check=True)


def build_page(model_path: Path, directory: Path) -> None:
    shutil.copy(model_path, directory / "weights.bin")
    for shader in Path("web/gpu").glob("*.wgsl"):
        shutil.copy(shader, directory)
    subprocess.run(
        [
            "node_modules/.bin/esbuild",
            "tests/gpu.js",
            '--define:MODEL_ID="test"',
            "--format=esm",
            "--bundle",
            f"--outfile={directory}/gpu.js",
        ],
        check=True,
    )
    (directory / "index.html").write_text(PAGE)


def compare_in_browser(directory: Path) -> dict:
    with serve(directory) as url, chromium(*SOFTWARE_WEBGPU) as browser:
        page = browser.new_page()
        page.on("console", lambda message: print(message.text, file=sys.stderr))
        page.goto(url)
        report = page.evaluate("async () => (await import('./gpu.js')).compareWithFixtures()")
        return report | {"chromium": browser.version}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path)
    model_path = parser.parse_args().pilot
    with TemporaryDirectory() as name:
        directory = Path(name)
        write_torch_fixtures(model_path, directory)
        write_native_fixtures(model_path, directory)
        build_page(model_path, directory)
        report = compare_in_browser(directory)
    report["pilot_sha256"] = hashlib.sha256(model_path.read_bytes()).hexdigest()
    report["torch"] = torch.__version__
    print(json.dumps(report, indent=2))
    assert report["throws"] == 48
    assert report["count"] == report["steps"] == 10_000
    assert report["maxCommandError"] < 0.0001
    assert report["maxMemoryError"] < 0.0001
    assert report["maxPositionError"] < 0.00001
    assert report["disputed"] == []


if __name__ == "__main__":
    main()
