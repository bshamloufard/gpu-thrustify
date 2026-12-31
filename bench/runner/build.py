import hashlib
import io
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

from .commands import run

DIST = Path("dist")

SIMD = "-C target-feature=+simd128"
WASM_BUILDS = [
    ("wasm", "bench", ""),
    ("packed", "bench,packed", ""),
    ("auto", "bench", SIMD),
    ("simd", "bench,packed", SIMD),
    ("opt", "packed", SIMD),
]

DEPLOYED_FILES = {
    "live.wasm": "e9d220d3f8a9445b728c7d27896cf6cc691999e2eafa2ab71db9b3dbddabbebf",
    "live.js": "01bd00ddf65769c636649e2ba346b69f248685b51af481858f60a1c81f373d0c",
}
# Has the markup, styles and worker that live.js was written for.
DEPLOYED_COMMIT = "4bdc460f48dd545609360da8be50797f49dbfe35"


def build() -> None:
    if not Path("node_modules/.bin/tsc").exists():
        run("npm", "ci")
    run("npm", "run", "build", THRUSTIFY_FAST="0")
    cargo_build("--example", "benchmark", "--features", "bench")
    for name, features, flags in WASM_BUILDS:
        target = "wasm32-unknown-unknown"
        cargo_build("--lib", "--target", target, "--features", features, RUSTFLAGS=flags)
        wasm = Path("target") / target / "release/thrustify.wasm"
        shutil.copyfile(wasm, DIST / f"{name}.wasm")
    extract_deployed_files()
    bundle()


def cargo_build(*arguments: str, **environment: str) -> None:
    run("cargo", "build", "--release", "--locked", *arguments, **environment)


def extract_deployed_files() -> None:
    with zipfile.ZipFile("bench/results/baseline.zip") as archive:
        for name, expected in DEPLOYED_FILES.items():
            data = archive.read(name)
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("Baseline mismatch")
            (DIST / name).write_bytes(data)


def bundle() -> None:
    run("node_modules/.bin/tsc", "-p", "bench/tsconfig.json")
    esbuild("bench/page/main.ts", "--outfile=dist/bench.js")
    shutil.copyfile("bench/page/index.html", DIST / "bench.html")
    for name, fast in [("stock", "false"), ("fast", "true")]:
        esbuild(
            "web/gpu/gpu-crowd.ts",
            f"--define:THRUSTIFY_FAST={fast}",
            f"--outfile=dist/runtime-{name}.js",
        )
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder)
        checkout_deployed_page(source)
        assemble_website("live", source)
        assemble_website("opt", source)


def esbuild(*arguments: str, cwd: Path | None = None) -> None:
    model_id = hashlib.sha256(Path("models/pilot.bin").read_bytes()).hexdigest()[:16]
    run(
        Path("node_modules/.bin/esbuild").absolute(),
        *arguments,
        "--bundle",
        "--format=esm",
        "--target=es2022",
        f'--define:MODEL_ID="{model_id}"',
        cwd=cwd,
    )


def checkout_deployed_page(folder: Path) -> None:
    archive = subprocess.check_output(["git", "archive", DEPLOYED_COMMIT, "web"])
    with tarfile.open(fileobj=io.BytesIO(archive)) as files:
        files.extractall(folder, filter="data")
    esbuild("verifier=web/review/verifier.ts", "style=web/style.css", "--outdir=.", cwd=folder)


def assemble_website(name: str, source: Path) -> None:
    folder = DIST / name
    folder.mkdir(exist_ok=True)
    pages = [source / "web/index.html", source / "verifier.js", source / "style.css"]
    shaders = source.glob("web/gpu/*.wgsl")
    for file in [*pages, *shaders, DIST / "pilot.bin", DIST / "tiny.js"]:
        shutil.copy(file, folder)
    shutil.copy(DIST / "live.js", folder / "main.js")
    shutil.copy(DIST / f"{name}.wasm", folder / "flight.wasm")
