"""Measure the built site on a local headless Chromium animation clock."""

import argparse
import gzip
import hashlib
import json
import math
import platform
import statistics
from itertools import pairwise
from pathlib import Path
from time import monotonic, sleep

from browser import chromium, serve

VIEWPORT = {"width": 1366, "height": 768}
COUNTS = (1, 256, 512)
# Offset in seconds and trusted keyboard input. Repeat every eight seconds.
SEQUENCE = (
    (0.2, "Space"),
    (0.85, "Space"),
    (2.4, "ArrowRight"),
    (3.5, "ArrowUp"),
    (4.7, "ArrowLeft"),
    (5.8, "ArrowDown"),
    (6.8, "ArrowRight"),
)


def distribution(samples):
    ordered = sorted(samples)
    if not ordered:
        return {"n": 0}
    return {
        "n": len(ordered),
        **{
            f"p{p}": round(ordered[math.ceil(len(ordered) * p / 100) - 1], 4)
            for p in (50, 95, 99)
        },
        "max": round(ordered[-1], 4),
    }


def summarize(trace, period):
    frames = trace["frames"]
    if len(frames) < 2:
        raise RuntimeError("No complete animation frame interval")
    timestamps, work, age, ticks = zip(*frames, strict=True)
    gaps = [b - a for a, b in pairwise(timestamps)]
    missed = sum(max(0, math.floor(gap / period + 0.5) - 1) for gap in gaps)
    delays = [written - start for start, _, written in trace["inputs"]]
    if min(gaps) < 0 or min(delays, default=0) < 0:
        raise ValueError("Non-monotonic frame or input timestamps")
    return {
        "trace_ms": round(timestamps[-1] - timestamps[0], 3),
        "observed_raf_hz": round(1000 / statistics.mean(gaps), 3),
        "frame_gap_ms": distribution(gaps),
        "app_work_ms": distribution(work),
        "pose_age_ms": distribution(age),
        "input_to_dom_ms": distribution(delays),
        "missed_refreshes": missed,
        "missed_fraction": missed / (missed + len(gaps)),
        "stalls_over_50_ms": sum(gap > 50 for gap in gaps),
        "repeated_ticks": sum(a == b for a, b in pairwise(ticks)),
        "physics_ticks": ticks[-1] - ticks[0],
    }


def cadence(page):
    # Keep the reference clock fixed for all workloads, even if the app stalls.
    timestamps = page.evaluate("""() => new Promise(resolve => {
        const times=[];
        function sample(t){
            times.push(t);
            if(times.length===91) resolve(times);
            else requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
    })""")
    gaps = [b - a for a, b in pairwise(timestamps)]
    period = statistics.median(gaps)
    return period, distribution(gaps)


def trial(page, url, count, seconds):
    page.goto(url)
    page.wait_for_function(
        "() => window.flightTrace && window.setCopies && window.resetTrace"
    )
    page.evaluate("n => window.setCopies(n)", count)
    page.locator("#power").focus()
    page.wait_for_timeout(1000)
    page.evaluate("() => window.resetTrace()")
    start = monotonic()
    sent = 0
    for cycle in range(0, seconds, 8):
        for offset, key in SEQUENCE:
            if cycle + offset >= seconds:
                break
            sleep(max(0, start + cycle + offset - monotonic()))
            page.keyboard.press(key)
            sent += 1
    sleep(max(0, start + seconds - monotonic()))
    trace = page.evaluate("() => window.flightTrace()")
    return trace, sent, page.locator("#backend").text_content()


def benchmark(seconds, runs, traces):
    if traces:
        traces.mkdir(parents=True, exist_ok=False)
    results = []
    with serve() as url, chromium() as browser:
        page = browser.new_page(viewport=VIEWPORT, device_scale_factor=1)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        period, baseline = cadence(page)
        for run in range(1, runs + 1):
            for count in COUNTS if run % 2 else reversed(COUNTS):
                trace, sent, backend = trial(page, url, count, seconds)
                if traces:
                    path = traces / f"{run}-{count}.json.gz"
                    path.write_bytes(gzip.compress(json.dumps(trace).encode(), mtime=0))
                results.append(
                    dict(
                        run=run,
                        worlds=count,
                        backend=backend,
                        keys_sent=sent,
                        **summarize(trace, period),
                    )
                )
    return {
        "environment": f"Headless Chromium {browser.version}, {platform.system()} {platform.machine()}",
        "limits": (
            "Browser callback intervals and keyboard event to DOM writes only. "
            "Physical presentation, touch latency, hardware refresh rates and thermal behavior unmeasured."
        ),
        "viewport": VIEWPORT,
        "dpr": 1,
        "seconds": seconds,
        "runs": runs,
        "sequence_8s": SEQUENCE,
        "build_sha256": {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(Path("dist").iterdir())
            if p.is_file()
        },
        "idle_raf_hz": round(1000 / period, 3),
        "idle_frame_gap_ms": baseline,
        "errors": errors,
        "results": results,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument(
        "--traces", type=Path, help="New directory for raw timing traces"
    )
    args = parser.parse_args()
    if args.seconds < 1 or args.runs < 1:
        parser.error("Positive duration and run count required")
    report = benchmark(args.seconds, args.runs, args.traces)
    print(json.dumps(report, indent=2, allow_nan=False))
    if report["errors"] or any(
        not run["input_to_dom_ms"]["n"] for run in report["results"]
    ):
        raise SystemExit("Page errors or missing input samples. Inspect the report.")
