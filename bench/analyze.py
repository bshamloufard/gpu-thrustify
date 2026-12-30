"""Aggregate the benchmark's JSONL events without external packages."""

from __future__ import annotations

import csv
import json
import math
import random
import sys
from collections import defaultdict
from pathlib import Path
from statistics import mean, median

BROWSERS = ["chrome", "safari"]
NAMES = ["wasm", "simd", "gpu", "gpu-pair"]
NS = [2**i for i in range(13)]
OPS = ["inference", "physics", "combined", "sweep", "verification"]
LABEL = {"wasm": "Wasm", "simd": "SIMD", "gpu": "GPU", "gpu-pair": "GPU+", "native": "ARM64"}
SEED = 4891


def rows(file):
    if file.exists():
        with file.open() as f:
            yield from map(json.loads, f)


def quantile(ordered, p):
    return ordered[max(0, math.ceil(p * len(ordered)) - 1)]


def stats(samples, trials=None):
    data = sorted(samples)
    if not data:
        return {}
    trials = data if trials is None else trials
    s = dict(n=len(data), p50=median(data), p95=quantile(data, 0.95), p99=quantile(data, 0.99))
    if len(trials) >= 3:
        # Bootstrap whole run estimates. Never resample correlated frames as IID.
        rng = random.Random(SEED)
        b = sorted(median(rng.choices(trials, k=len(trials))) for _ in range(2000))
        s["ci95"] = [quantile(b, 0.025), quantile(b, 0.975)]
    return s


def compute(path):
    blocks = defaultdict(list)
    for browser in BROWSERS:
        for mode in ["tune", "core", "serial", "confirm"]:
            for v in rows(path / f"{browser}-{mode}.jsonl"):
                if v["type"] != "compute" or v["rep"] < 0:
                    continue
                for r in v["samples"]:
                    key = (
                        "core" if mode == "serial" else mode,
                        browser,
                        r["name"],
                        r["kind"],
                        r["n"],
                        r["serial"],
                    )
                    divisor = r["iterations"] if r["kind"] < 3 else 1
                    blocks[key].append(r["us"] / divisor)
    for r in rows(path / "native.jsonl"):
        key = ("core", "native", "native", r["kind"], r["n"], False)
        blocks[key].extend(t / (r["iterations"] if r["kind"] < 3 else 1) for t in r["us"])
    for r in rows(path / "native-serial.jsonl"):
        key = ("core", "native", "native", r["kind"], r["n"], True)
        blocks[key].extend(t / r["iterations"] for t in r["us"])
    results = []
    for (stage, browser, name, k, n, serial), samples in sorted(blocks.items()):
        us = stats(samples)
        freq = n * 1e6 / us["p50"]
        results.append(
            dict(
                stage=stage,
                browser=browser,
                backend=name,
                op=OPS[k],
                buttons=n,
                serial=serial,
                us=us,
                decisions_s=freq * [1, 0, 1, 300, 300][k],
                physics_steps_s=freq * [0, 1, 4, 1200, 1200][k],
                simulated_seconds_s=freq * [0, 0, 1 / 60, 5, 5][k],
                trials_s=freq if k >= 3 else None,
            )
        )
    return results


def pacing(times, rate):
    gaps = [b - a for a, b in zip(times, times[1:])]
    missed = sum(max(0, math.floor(rate * g / 1000 + 0.5) - 1) for g in gaps)
    return gaps, missed


def frames(path, mode="frames"):
    grouped = defaultdict(list)
    for b in BROWSERS:
        for r in rows(path / f"{b}-{mode}.jsonl"):
            if r["type"] == "frames":
                grouped[b, r["name"], r["n"], r["rate"]].append(r)
    out = []
    for (browser, name, n, rate), runs in sorted(grouped.items()):
        gaps = []
        missed = 0
        fps = []
        work = []
        completed = []
        for r in runs:
            g, m = pacing([s["ts"] for s in r["samples"]], rate)
            gaps += g
            missed += m
            fps.append(1000 / mean(g))
            work.extend(s["work"] for s in r["samples"])
            completed.extend(s["complete"] for s in r["samples"] if "complete" in s)
        fraction = missed / (len(gaps) + missed)
        # Conservative application-clock criterion across independent traces.
        smooth = (
            all(r["visible"] for r in runs)
            and fraction <= 0.01
            and min(fps) >= 0.97 * rate
            and quantile(sorted(gaps), 0.95) <= 1250 / rate
        )
        out.append(
            dict(
                browser=browser,
                backend=name,
                buttons=n,
                hz=rate,
                traces=len(runs),
                fps=stats(fps),
                gap_ms=stats(gaps, []),
                work_ms=stats(work, []),
                gpu_complete_ms=stats(completed, []),
                missed=missed,
                missed_fraction=fraction,
                smooth=smooth,
            )
        )
    return out


def app(path):
    out = []
    for b in BROWSERS:
        data = list(rows(path / f"{b}-ui.jsonl"))
        clock = next((x for x in data if x["type"] == "clock"), None)
        if not clock:
            continue
        rate = 120 if median(clock["gaps"]) < 10 else 60
        for name in ["live", "opt"]:
            site = [r for r in data if r["type"] == "site" and r["name"] == name and r["rep"] >= 0]
            traces = [r for r in data if r["type"] == "ui" and r["name"] == name]
            if not site:
                continue
            gaps = []
            work = []
            delays = []
            missed = 0
            fps = []
            for r in traces:
                trace = r["trace"]
                gs, m = pacing([v[0] for v in trace["frames"]], rate)
                gaps += gs
                missed += m
                fps.append(1000 / mean(gs))
                work.extend(v[1] for v in trace["frames"])
                delays.extend(t1 - t0 for t0, _, t1 in trace["inputs"])
            out.append(
                dict(
                    browser=b,
                    backend=name,
                    hz=rate,
                    step4_us=stats(r["stepUs"] for r in site),
                    verify_ms=stats(r["verifyMs"] for r in site),
                    worker_ms=stats(r["workerMs"] for r in traces),
                    fps=stats(fps),
                    gap_ms=stats(gaps, []),
                    work_ms=stats(work, []),
                    input_to_dom_ms=stats(delays, []),
                    missed=missed,
                    missed_fraction=missed / max(1, len(gaps) + missed),
                    verdict_counts=[site[0]["verdicts"].count(i) for i in range(4)],
                )
            )
    return out


def energy(path):
    groups = defaultdict(list)
    for b in [*BROWSERS, "native"]:
        sensors = list(rows(path / f"{b}-power-sensors.jsonl"))
        chip = list(rows(path / f"{b}-chip.jsonl"))
        for r in rows(path / f"{b}-power.jsonl"):
            if r["type"] != "energy":
                continue
            samples = [s for s in sensors if r["start"] <= s["t"] <= r["end"]]
            if not samples:
                continue
            # AppleSmartBattery load counters can lag a minute. Use only 400 ms
            # whole-chip intervals entirely inside the steady-state interval.
            power = [s for s in chip if r["start"] + 0.4 <= s["t"] <= r["end"]]
            dps = r["cycles"] * r["n"] / (r["end"] - r["start"])
            result = {"decisions_s": dps}
            if len(power) >= 5 and min(s["chip_power"] for s in power) > 0:
                for key in (
                    "chip_power",
                    "cpu_power",
                    "gpu_power",
                    "ram_power",
                    "gpu_active_ratio",
                    "cpu_active_ratio",
                ):
                    result[key] = mean(s[key] for s in power)
                if dps:
                    result["uJ_per_decision"] = result["chip_power"] * 1e6 / dps
            for key, div in [("cpuPct", 1), ("gpuPct", 1), ("rssKiB", 1024), ("gpuBytes", 1048576)]:
                vals = [s[key] / div for s in samples if s[key] is not None]
                if vals:
                    result[
                        {"rssKiB": "processRSSMiB", "gpuBytes": "systemGpuMiB"}.get(key, key)
                    ] = mean(vals)
            groups[b, r["name"], r["n"]].append(result)
    return [
        dict(
            browser=b,
            backend=name,
            buttons=n,
            **{
                k: stats(a[k] for a in runs if k in a) for k in sorted({k for a in runs for k in a})
            },
        )
        for (b, name, n), runs in sorted(groups.items())
    ]


def check(path):
    failures = []
    overhead = {}
    parity = []
    clocks = []
    native = {r["kind"]: r["states"][46::47] for r in rows(path / "native.jsonl") if r["states"]}
    for b in BROWSERS:
        for mode in [
            "core",
            "serial",
            "confirm",
            "tune",
            "frames",
            "ui",
            "power",
            "integration",
            "sustained",
        ]:
            records = list(rows(path / f"{b}-{mode}.jsonl"))
            if not records:
                continue
            if records[-1]["type"] != "done":
                failures.append([b, mode, "incomplete"])
            if any(not r["visible"] for r in records):
                failures.append([b, mode, "hidden"])
            for r in records:
                if r["type"] == "clock":
                    clocks.append(dict(browser=b, mode=mode, gap_ms=stats(r["gaps"], [])))
                if r["type"] == "runtime" and r["different"]:
                    failures.append([b, mode, "GPU runtime differs"])
                if r["type"] == "replay" and r["mismatches"]:
                    failures.append([b, mode, "Wasm replay differs"])
                if r["type"] == "parity":
                    parity.append(
                        dict(
                            browser=b,
                            stage=mode,
                            **{
                                k: v
                                for k, v in r.items()
                                if k not in ["type", "t", "outcomes", "visible", "mode"]
                            },
                        )
                    )
                    if r["name"] == "simd" and (r["mismatches"] or r["different"]):
                        failures.append([b, mode, r["label"], "SIMD differs"])
                    if r["name"] in ("gpu", "gpu-pair") and r["different"]:
                        failures.append([b, mode, r["label"], "FP32 settling mismatch"])
                    if r["name"] == "gpu-pair" and r["gpuDifferences"] != 0:
                        failures.append([b, mode, r["label"], "GPU+ differs"])
                    if (
                        r["name"] == "wasm"
                        and r["kind"] in native
                        and r["outcomes"] != native[r["kind"]]
                    ):
                        failures.append([b, mode, r["label"], "native verdict mismatch"])
                if r["type"] == "overheads" and mode == "core":
                    overhead[b] = {k: stats(q[k] * 1000 for q in r["rows"]) for k in r["rows"][0]}
                if r["type"] == "site" and 4 in native and r["verdicts"] != native[4]:
                    failures.append([b, mode, r["label"], "website verdict mismatch"])
    return dict(flags=failures, overheads_us=overhead, parity=parity, clocks=clocks)


def comparisons(measurements):
    out = []
    for browser in BROWSERS:
        for op in OPS[:3]:
            for serial in [False, True]:
                for n in NS:
                    vals = {
                        r["backend"]: r["us"]
                        for r in measurements
                        if r["stage"] == "core"
                        and r["op"] == op
                        and r["browser"] in (browser, "native")
                        and r["buttons"] == n
                        and r["serial"] == serial
                    }
                    if any(k not in vals for k in NAMES):
                        continue
                    winner = min(NAMES, key=lambda k: vals[k]["p50"])
                    out.append(
                        dict(
                            browser=browser,
                            op=op,
                            serial=serial,
                            buttons=n,
                            web_winner=winner,
                            all_winner=min(vals, key=lambda k: vals[k]["p50"]),
                            **{k: round(v["p50"], 5) for k, v in vals.items()},
                        )
                    )
    return out


def write_csv(file, data):
    if not data:
        return
    with file.open("w", newline="") as f:
        writer = csv.DictWriter(
            f, fieldnames=list(dict.fromkeys(k for r in data for k in r)), lineterminator="\n"
        )
        writer.writeheader()
        writer.writerows(data)


def summarize(path):
    data = dict(
        machine=json.loads((path / "machine.json").read_text()),
        compute=compute(path),
        app=app(path),
        frames=frames(path),
        sustained=frames(path, "sustained"),
        energy=energy(path),
        **check(path),
    )
    data["comparisons"] = comparisons(data["compute"])
    (path / "summary.json").write_text(json.dumps(data, indent=2, allow_nan=False))
    write_csv(path / "fastest.csv", data["comparisons"])
    for name in ("compute", "energy", "app", "frames", "sustained"):
        tidy = []
        for record in data[name]:
            line = {}
            for key, value in record.items():
                if isinstance(value, dict):
                    for metric, estimate in value.items():
                        if metric == "ci95":
                            line[key + "_lower95"], line[key + "_upper95"] = estimate
                        else:
                            line[key + "_" + metric] = estimate
                else:
                    line[key] = value
            tidy.append(line)
        write_csv(path / (name + ".csv"), tidy)
    print("Flags", data["flags"])
    return data


if __name__ == "__main__":
    summarize(Path(sys.argv[1]))
