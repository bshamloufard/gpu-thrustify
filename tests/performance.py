"""Measure the built site on a local headless Chromium animation clock."""

import argparse
import gzip
import hashlib
import json
import math
import platform
import statistics
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path
from time import monotonic, sleep

from browser import chromium, serve
from playwright.sync_api import Page

POWER_BUTTON = "#power"
BACKEND_LABEL = "#backend"

VIEWPORT = {"width": 1366, "height": 768}
WORLD_COUNTS = (1, 256, 512)
CYCLE_SECONDS = 8
# Seconds into each cycle and the key to press.
KEY_SEQUENCE = (
    (0.2, "Enter"),
    (0.85, "Enter"),
    (2.4, "ArrowRight"),
    (3.5, "ArrowUp"),
    (4.7, "ArrowLeft"),
    (5.8, "ArrowDown"),
    (6.8, "ArrowRight"),
)
LIMITS = (
    "Browser callback intervals and keyboard event to DOM writes only. "
    "Physical presentation, touch latency, hardware refresh rates and thermal behavior unmeasured."
)
SAMPLE_FRAME_TIMES = """() => new Promise(resolve => {
    const times = [];
    function sample(time) {
        times.push(time);
        if (times.length === 91) resolve(times);
        else requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
})"""


@dataclass(frozen=True)
class Measurement:
    run: int
    worlds: int
    backend: str
    keys_sent: int
    trace: dict


@dataclass(frozen=True)
class Session:
    browser_version: str
    idle_gaps_ms: list[float]
    measurements: list[Measurement]
    page_errors: list[str]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--traces", type=Path, help="New directory for raw timing traces")
    args = parser.parse_args()
    if args.seconds < 1 or args.runs < 1:
        parser.error("Positive duration and run count required")
    session = run_session(args.seconds, args.runs, args.traces)
    report = describe(session, args.seconds, args.runs)
    print(json.dumps(report, indent=2, allow_nan=False))
    all_sampled = all(measurement.trace["inputs"] for measurement in session.measurements)
    if session.page_errors or not all_sampled:
        raise SystemExit("Page errors or missing input samples. Inspect the report.")


def run_session(seconds: int, runs: int, traces: Path | None) -> Session:
    if traces:
        traces.mkdir(parents=True)
    with serve() as url, chromium() as browser:
        page = browser.new_page(viewport=VIEWPORT, device_scale_factor=1)
        page_errors = []
        page.on("pageerror", lambda error: page_errors.append(str(error)))
        idle_times = page.evaluate(SAMPLE_FRAME_TIMES)
        measurements = []
        for run in range(1, runs + 1):
            for worlds in WORLD_COUNTS if run % 2 else reversed(WORLD_COUNTS):
                measurement = measure(page, url, run, worlds, seconds)
                measurements.append(measurement)
                if traces:
                    save_trace(measurement, traces)
        return Session(browser.version, gaps(idle_times), measurements, page_errors)


def measure(page: Page, url: str, run: int, worlds: int, seconds: int) -> Measurement:
    page.goto(url)
    page.wait_for_function("() => window.flightTrace && window.setCopies && window.resetTrace")
    page.evaluate("n => window.setCopies(n)", worlds)
    page.locator(POWER_BUTTON).focus()
    page.wait_for_timeout(1000)
    page.evaluate("() => window.resetTrace()")
    keys_sent = press_keys(page, seconds)
    trace = page.evaluate("() => window.flightTrace()")
    backend = page.locator(BACKEND_LABEL).text_content()
    return Measurement(run, worlds, backend, keys_sent, trace)


def press_keys(page: Page, seconds: int) -> int:
    start = monotonic()
    presses = [
        (cycle + offset, key)
        for cycle in range(0, seconds, CYCLE_SECONDS)
        for offset, key in KEY_SEQUENCE
        if cycle + offset < seconds
    ]
    for time, key in presses:
        sleep(max(0, start + time - monotonic()))
        page.keyboard.press(key)
    sleep(max(0, start + seconds - monotonic()))
    return len(presses)


def save_trace(measurement: Measurement, traces: Path) -> None:
    path = traces / f"{measurement.run}-{measurement.worlds}.json.gz"
    path.write_bytes(gzip.compress(json.dumps(measurement.trace).encode(), mtime=0))


def describe(session: Session, seconds: int, runs: int) -> dict:
    refresh_ms = statistics.median(session.idle_gaps_ms)
    system = f"{platform.system()} {platform.machine()}"
    return {
        "environment": f"Headless Chromium {session.browser_version}, {system}",
        "limits": LIMITS,
        "viewport": VIEWPORT,
        "dpr": 1,
        "seconds": seconds,
        "runs": runs,
        "sequence_8s": KEY_SEQUENCE,
        "build_sha256": {
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in sorted(Path("dist").iterdir())
            if path.is_file()
        },
        "idle_raf_hz": round(1000 / refresh_ms, 3),
        "idle_frame_gap_ms": distribution(session.idle_gaps_ms),
        "errors": session.page_errors,
        "results": [summarize(measurement, refresh_ms) for measurement in session.measurements],
    }


def summarize(measurement: Measurement, refresh_ms: float) -> dict:
    frames, inputs = measurement.trace["frames"], measurement.trace["inputs"]
    if len(frames) < 2:
        raise RuntimeError("No complete animation frame interval")
    times, work_ms, pose_ages_ms, ticks = zip(*frames, strict=True)
    gaps_ms = gaps(times)
    delays_ms = [displayed - pressed for pressed, _, displayed in inputs]
    if min(gaps_ms) < 0 or min(delays_ms, default=0) < 0:
        raise ValueError("Non-monotonic frame or input timestamps")
    missed = sum(max(0, math.floor(gap / refresh_ms + 0.5) - 1) for gap in gaps_ms)
    return {
        "run": measurement.run,
        "worlds": measurement.worlds,
        "backend": measurement.backend,
        "keys_sent": measurement.keys_sent,
        "trace_ms": round(times[-1] - times[0], 3),
        "observed_raf_hz": round(1000 / statistics.mean(gaps_ms), 3),
        "frame_gap_ms": distribution(gaps_ms),
        "app_work_ms": distribution(work_ms),
        "pose_age_ms": distribution(pose_ages_ms),
        "input_to_dom_ms": distribution(delays_ms),
        "missed_refreshes": missed,
        "missed_fraction": missed / (missed + len(gaps_ms)),
        "stalls_over_50_ms": sum(gap > 50 for gap in gaps_ms),
        "repeated_ticks": gaps(ticks).count(0),
        "physics_ticks": ticks[-1] - ticks[0],
    }


def gaps(values: Sequence[float]) -> list[float]:
    return [after - before for before, after in pairwise(values)]


def distribution(samples: Sequence[float]) -> dict:
    if not samples:
        return {"n": 0}
    ordered = sorted(samples)

    def percentile(percent: int) -> float:
        return round(ordered[math.ceil(len(ordered) * percent / 100) - 1], 4)

    return {
        "n": len(ordered),
        "p50": percentile(50),
        "p95": percentile(95),
        "p99": percentile(99),
        "max": percentile(100),
    }


if __name__ == "__main__":
    main()
