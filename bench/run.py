"""Local macOS runner. Only benchmark assets are served, on the loopback interface."""

from __future__ import annotations

import argparse
import hashlib
import http.server
import json
import os
import platform
import random
import re
import secrets
import shutil
import subprocess as sp
import threading
import time
import zipfile
from pathlib import Path
from urllib.parse import urlencode

import sensors

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
os.environ["PATH"] = f"{Path.home()}/.cargo/bin:" + os.environ["PATH"]
DIST = Path("dist")
SEED = 4891
COUNTS = [2**k for k in range(13)]
LIVE = "e9d220d3f8a9445b728c7d27896cf6cc691999e2eafa2ab71db9b3dbddabbebf"
LIVE_JS = "01bd00ddf65769c636649e2ba346b69f248685b51af481858f60a1c81f373d0c"
BROWSERS = {"chrome": "Google Chrome", "safari": "Safari"}


def output(*cmd: str) -> str:
    return sp.check_output(cmd, text=True).strip()


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build() -> None:
    if not Path("node_modules/.bin/tsc").exists():
        sp.run(["npm", "ci"], check=True)
    sp.run(["npm", "run", "build"], env=dict(os.environ, THRUSTIFY_FAST="0"), check=True)
    sp.run(
        [
            "cargo",
            "build",
            "--locked",
            "--release",
            "--example",
            "benchmark",
            "--features",
            "bench",
        ],
        check=True,
    )
    for name, features, flags in [
        ("wasm", "bench", ""),
        ("packed", "bench,packed", ""),
        ("auto", "bench", "-C target-feature=+simd128"),
        ("simd", "bench,packed", "-C target-feature=+simd128"),
        ("opt", "packed", "-C target-feature=+simd128"),
    ]:
        sp.run(
            [
                "cargo",
                "build",
                "--release",
                "--locked",
                "--lib",
                "--target",
                "wasm32-unknown-unknown",
                "--features",
                features,
            ],
            env=dict(os.environ, RUSTFLAGS=flags),
            check=True,
        )
        shutil.copyfile(
            "target/wasm32-unknown-unknown/release/thrustify.wasm", DIST / f"{name}.wasm"
        )
    # Exact previously measured public web payloads. Never run a silently changed site.
    with zipfile.ZipFile("bench/results/baseline.zip") as z:
        for name, sha in [("live.wasm", LIVE), ("live.js", LIVE_JS)]:
            data = z.read(name)
            if hashlib.sha256(data).hexdigest() != sha:
                raise ValueError("Baseline mismatch")
            (DIST / name).write_bytes(data)
    bundle()


def bundle() -> None:
    sp.run(["node_modules/.bin/tsc", "-p", "bench/tsconfig.json"], check=True)
    model = digest(Path("models/pilot.bin"))[:16]
    sp.run(
        [
            "node_modules/.bin/esbuild",
            "bench/main.ts",
            "--bundle",
            "--format=esm",
            "--target=es2022",
            f'--define:MODEL_ID="{model}"',
            "--outfile=dist/bench.js",
        ],
        check=True,
    )
    for version in ["stock", "fast"]:
        sp.run(
            [
                "node_modules/.bin/esbuild",
                "web/gpu/runtime.ts",
                "--bundle",
                "--format=esm",
                "--target=es2022",
                f'--define:MODEL_ID="{model}"',
                "--define:THRUSTIFY_FAST=" + str(version == "fast").lower(),
                f"--outfile=dist/runtime-{version}.js",
            ],
            check=True,
        )
    shutil.copyfile("bench/index.html", DIST / "bench.html")
    for backend in ["live", "opt"]:
        sub = DIST / backend
        sub.mkdir(exist_ok=True)
        for name in [
            "pilot.bin",
            "index.html",
            "verifier.js",
            "main.js",
            "style.css",
            "tiny.js",
            "pilot.wgsl",
            "world.wgsl",
            "draw.wgsl",
        ]:
            shutil.copyfile(DIST / name, sub / name)
        shutil.copyfile(DIST / f"{backend}.wasm", sub / "flight.wasm")
        shutil.copyfile(DIST / "live.js", sub / "main.js")


def environment() -> dict:
    info = output("system_profiler", "SPHardwareDataType", "SPDisplaysDataType")
    return dict(
        machine=platform.machine(),
        macOS=output("sw_vers"),
        hardware=[
            s.strip()
            for s in info.splitlines()
            if re.match(
                r"\s*(Model (Name|Identifier|Number)|Chip|Total Number of Cores|Memory|Chipset Model|Metal Support|Resolution):",
                s,
            )
        ],
        power=output("pmset", "-g", "batt").splitlines()[0],
        browsers={
            k: output(
                "plutil",
                "-extract",
                "CFBundleShortVersionString",
                "raw",
                f"/Applications/{v}.app/Contents/Info.plist",
            )
            for k, v in BROWSERS.items()
        },
        rust=output("rustc", "-V"),
        node=output("node", "-v"),
        seed=SEED,
        git=output("git", "rev-parse", "HEAD"),
        base="4bdc460f48dd545609360da8be50797f49dbfe35",
        hashes={
            f.name: digest(f)
            for f in DIST.iterdir()
            if f.suffix in (".wasm", ".bin", ".wgsl", ".js")
        },
    )


def emit(file: Path, record: dict) -> None:
    with file.open("a") as f:
        print(json.dumps(record, separators=(",", ":"), allow_nan=False), file=f)


def telemetry(stop: threading.Event, path: Path, browser: str) -> None:
    def value(data: str, key: str):
        m = re.search(f'"{key}"=(\\d+)', data)
        return int(m[1]) if m else None

    while not stop.wait(0.45):
        t = time.time()
        gpu = output("ioreg", "-r", "-c", "AGXAccelerator")
        bat = output("ioreg", "-r", "-c", "AppleSmartBattery")
        lines = output("ps", "-A", "-o", "%cpu=,rss=,comm=").splitlines()
        proc = [
            s.split(None, 2)
            for s in lines
            if (
                "Google Chrome" in s
                if browser == "chrome"
                else "WebKit." in s or s.endswith("/Safari")
            )
        ]
        emit(
            path,
            dict(
                t=t,
                gpuPct=value(gpu, "Device Utilization %"),
                gpuBytes=value(gpu, "In use system memory"),
                systemMW=value(bat, "SystemLoad"),
                loadCounter=value(bat, "SystemLoadAccumulatorCount"),
                powerIn=value(bat, "SystemPowerIn"),
                battery=value(bat, "BatteryPower"),
                cpuPct=sum(float(p[0]) for p in proc),
                rssKiB=sum(int(p[1]) for p in proc),
            ),
        )


def browser_run(folder: Path, browser: str, modes: list[str], variants: str) -> None:
    token = secrets.token_hex(16)
    stop = threading.Event()
    failed = []

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=DIST, **kwargs)

        def log_message(self, *args):
            if self.command == "GET":
                print("GET", self.path.split("?")[0], flush=True)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            super().end_headers()

        def do_POST(self):
            if self.path != "/" + token or int(self.headers["Content-Length"]) > 32_000_000:
                return self.send_error(403)
            row = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            mode = row["mode"]
            if mode not in modes:
                return self.send_error(400)
            if mode == "power" and row["type"] == "clock":
                sampler.start()
                chip.start()
            emit(folder / f"{browser}-{mode}.jsonl", row)
            print(
                browser, mode, row["type"], row.get("label", ""), row.get("error", ""), flush=True
            )
            self.send_response(204)
            self.end_headers()
            if row["type"] == "error" or (row["type"] == "done" and mode == modes[-1]):
                if "error" in row:
                    failed.append(row)
                stop.set()

    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        query = urlencode(dict(mode=",".join(modes), token=token, seed=SEED, variants=variants))
        url = f"http://127.0.0.1:{server.server_port}/bench.html?{query}"
        server.timeout = 0.3
        print("Starting", browser, modes, flush=True)
        sp.run(["open", "-na" if browser == "safari" else "-a", BROWSERS[browser], url], check=True)
        sampler = threading.Thread(
            target=telemetry,
            args=(stop, folder / f"{browser}-power-sensors.jsonl", browser),
            daemon=True,
        )

        chip = threading.Thread(
            target=sensors.sample, args=(folder / f"{browser}-chip.jsonl", stop), daemon=True
        )
        start = time.monotonic()
        while not stop.is_set() and time.monotonic() - start < 1200:
            server.handle_request()
        if not stop.is_set():
            stop.set()
            raise TimeoutError(url)
        if chip.is_alive():
            chip.join(3)
        if failed:
            raise RuntimeError(failed)


def native_energy(folder: Path):
    sensors.setup()
    stop = threading.Event()
    chip = threading.Thread(
        target=sensors.sample, args=(folder / "native-chip.jsonl", stop), daemon=True
    )
    chip.start()
    rng = random.Random(SEED)
    try:
        for rep in range(3):
            for n in rng.sample([1, 256, 4096], 3):
                batch = {1: 512, 256: 32, 4096: 4}[n]
                with sp.Popen(
                    ["target/release/examples/benchmark", str(n), "2", str(batch), "0"],
                    stdout=sp.PIPE,
                    text=True,
                ) as proc:
                    while proc.poll() is None:
                        time.sleep(0.45)
                        if proc.poll() is not None:
                            break
                        sample = sp.run(
                            ["ps", "-p", str(proc.pid), "-o", "%cpu=,rss="],
                            capture_output=True,
                            text=True,
                        )
                        if sample.returncode == 0:
                            cpu, rss = sample.stdout.split()
                            emit(
                                folder / "native-power-sensors.jsonl",
                                dict(
                                    t=time.time(),
                                    cpuPct=float(cpu),
                                    rssKiB=int(rss),
                                    gpuPct=None,
                                    gpuBytes=None,
                                ),
                            )
                    if proc.returncode != 0:
                        raise RuntimeError("Native benchmark failed")
                    result = json.load(proc.stdout)
                emit(
                    folder / "native-power.jsonl",
                    dict(type="energy", name="native", n=n, rep=rep, **result),
                )
    finally:
        stop.set()
        chip.join(3)


def native_serial(folder: Path):
    tasks = [(n, k) for n in COUNTS for k in range(3)]
    rng = random.Random(SEED)
    for trial in range(3):
        rng.shuffle(tasks)
        for n, k in tasks:
            reps = max(1, min(32, 4096 // n))
            v = json.loads(
                output("target/release/examples/benchmark", str(n), str(k), str(reps), "3")
            )
            emit(
                folder / "native-serial.jsonl",
                dict(type="native", n=n, kind=k, iterations=reps, trial=trial, us=v["us"]),
            )


def native(folder: Path):
    rng = random.Random(SEED)
    tasks = [
        (n, k, max(4, min(8192 if k == 1 else 2048, (131072 if k == 1 else 8192) // n)))
        for n in COUNTS
        for k in range(3)
    ]
    tasks += [(256, 3, 1200), (256, 4, 1)]
    exe = "target/release/examples/benchmark"
    for trial in range(3):
        rng.shuffle(tasks)
        for n, k, reps in tasks:
            v = json.loads(output(exe, str(n), str(k), str(reps), "3" if k < 3 else "1"))
            emit(
                folder / "native.jsonl",
                dict(
                    type="native",
                    n=n,
                    kind=k,
                    iterations=reps,
                    trial=trial,
                    us=v["us"],
                    states=v["states"] if k >= 3 and trial == 0 else None,
                ),
            )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--folder", type=Path, default=Path("runs") / time.strftime("%Y%m%d-%H%M%S"))
    p.add_argument(
        "--modes",
        default="baseline,integration,tune,confirm,core,serial,ui,frames,sustained,power,native,native-serial,native-energy",
    )
    p.add_argument("--browsers", default="chrome,safari")
    p.add_argument("--variants", default="")
    p.add_argument("--skip-build", action="store_true")
    p.add_argument("--bundle", action="store_true")
    args = p.parse_args()
    if not args.skip_build:
        build()
    elif args.bundle:
        bundle()
    args.folder.mkdir(exist_ok=True, parents=True)
    (args.folder / "machine.json").write_text(json.dumps(environment(), indent=2))
    modes = args.modes.split(",")
    browser_modes = [m for m in modes if m and not m.startswith("native")]
    if "power" in modes:
        sensors.setup()
    if browser_modes:
        for browser in args.browsers.split(","):
            browser_run(args.folder, browser, browser_modes, args.variants)
    if "native" in modes:
        native(args.folder)
    if "native-serial" in modes:
        native_serial(args.folder)
    if "native-energy" in modes:
        native_energy(args.folder)
    from analyze import summarize
    from charts import charts

    charts(args.folder, summarize(args.folder))
    print(args.folder)
