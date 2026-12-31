import hashlib
import json
import re
import subprocess
import tarfile
import time
from collections.abc import Callable
from pathlib import Path
from threading import Event, Thread

from records import append_record

from .commands import output, run

LOAD_INTERVAL_S = 0.45

# A pinned Homebrew bottle, which needs neither an installation nor privileges.
MACMON = Path("runs/macmon/0.13.0/bin/macmon")
MACMON_SHA256 = "170195aa9ee2a453ef1087ba5fa551477955085577eb2146819e4fb288beb59d"
CHIP_FIELDS = [
    "chip_power",
    "cpu_power",
    "gpu_power",
    "ram_power",
    "gpu_active_ratio",
    "cpu_active_ratio",
    "sys_power",
]


def install_macmon() -> None:
    if MACMON.is_file():
        return
    bottle = Path("runs/macmon.tar.gz")
    bottle.parent.mkdir(exist_ok=True)
    url = f"https://ghcr.io/v2/homebrew/core/macmon/blobs/sha256:{MACMON_SHA256}"
    run("curl", "-fsSL", "-H", "Authorization: Bearer QQ==", url, "-o", bottle)
    if hashlib.sha256(bottle.read_bytes()).hexdigest() != MACMON_SHA256:
        raise ValueError("Unexpected macmon 0.13.0 bottle")
    with tarfile.open(bottle) as archive:
        archive.extract(str(MACMON.relative_to("runs")), path="runs", filter="data")


def start_sampler(sample: Callable[..., None], *arguments) -> Thread:
    sampler = Thread(target=sample, args=arguments, daemon=True)
    sampler.start()
    return sampler


def sample_chip(file: Path, stop: Event) -> None:
    command = [MACMON, "pipe", "-i", "400"]
    with subprocess.Popen(command, text=True, stdout=subprocess.PIPE) as macmon:
        try:
            for line in macmon.stdout:
                if stop.is_set():
                    break
                reading = json.loads(line)
                sample = {name: reading.get(name) for name in CHIP_FIELDS}
                sample["t"] = time.time()
                with file.open("a") as lines:
                    print(json.dumps(sample), file=lines)
        finally:
            macmon.terminate()


def sample_load(file: Path, stop: Event, browser: str) -> None:
    while not stop.wait(LOAD_INTERVAL_S):
        now = time.time()
        gpu = output("ioreg", "-r", "-c", "AGXAccelerator")
        battery = output("ioreg", "-r", "-c", "AppleSmartBattery")
        processes = output("ps", "-A", "-o", "%cpu=,rss=,comm=").splitlines()
        usage = [line.split()[:2] for line in processes if belongs_to(browser, line)]
        sample = {
            "t": now,
            "gpuPct": registry_value(gpu, "Device Utilization %"),
            "gpuBytes": registry_value(gpu, "In use system memory"),
            "systemMW": registry_value(battery, "SystemLoad"),
            "loadCounter": registry_value(battery, "SystemLoadAccumulatorCount"),
            "powerIn": registry_value(battery, "SystemPowerIn"),
            "battery": registry_value(battery, "BatteryPower"),
            "cpuPct": sum(float(cpu) for cpu, _ in usage),
            "rssKiB": sum(int(memory) for _, memory in usage),
        }
        append_record(file, sample)


def belongs_to(browser: str, process: str) -> bool:
    if browser == "chrome":
        return "Google Chrome" in process
    return "WebKit." in process or process.endswith("/Safari")


def registry_value(registry: str, name: str) -> int | None:
    match = re.search(f'"{name}"=(\\d+)', registry)
    return int(match[1]) if match else None
