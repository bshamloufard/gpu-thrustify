from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from statistics import mean

from cases import BROWSERS
from records import Record, read_lines

from .distribution import Distribution
from .tables import Row

METRICS = {
    "cpuPct": ("cpuPct", 1),
    "gpuPct": ("gpuPct", 1),
    "rssKiB": ("processRSSMiB", 1024),
    "gpuBytes": ("systemGpuMiB", 1024**2),
    "chip_power": ("chip_power", 1),
    "cpu_power": ("cpu_power", 1),
    "gpu_power": ("gpu_power", 1),
    "ram_power": ("ram_power", 1),
    "gpu_active_ratio": ("gpu_active_ratio", 1),
    "cpu_active_ratio": ("cpu_active_ratio", 1),
}
# A chip sample averages the time before it.
CHIP_SAMPLE_S = 0.4
MIN_CHIP_SAMPLES = 5


@dataclass(frozen=True)
class EnergyWindow(Record):
    type = "energy"
    backend: str
    buttons: int
    start: float
    end: float
    cycles: int


@dataclass(frozen=True)
class SensorSample:
    time: float
    metrics: dict[str, float]


@dataclass(frozen=True)
class EnergyRow(Row):
    browser: str
    backend: str
    buttons: int
    metrics: dict[str, Distribution]


def energy_rows(folder: Path) -> list[EnergyRow]:
    groups = defaultdict(list)
    for browser in [*BROWSERS, "native"]:
        load_samples = read_samples(folder / f"{browser}-power-sensors.jsonl")
        chip_samples = read_samples(folder / f"{browser}-chip.jsonl")
        for window in EnergyWindow.read(folder / f"{browser}-power.jsonl"):
            load = samples_between(load_samples, window.start, window.end)
            chip_start = window.start + CHIP_SAMPLE_S
            chip = samples_between(chip_samples, chip_start, window.end)
            if load:
                case = browser, window.backend, window.buttons
                groups[case].append(window_metrics(window, load, chip))
    return [
        EnergyRow(*case, metric_distributions(windows)) for case, windows in sorted(groups.items())
    ]


def read_samples(file: Path) -> list[SensorSample]:
    samples = []
    for raw in read_lines(file):
        metrics = {
            column: raw[field] / divisor
            for field, (column, divisor) in METRICS.items()
            if raw.get(field) is not None
        }
        samples.append(SensorSample(raw["t"], metrics))
    return samples


def samples_between(samples: list[SensorSample], start: float, end: float) -> list[SensorSample]:
    return [sample for sample in samples if start <= sample.time <= end]


def window_metrics(
    window: EnergyWindow, load: list[SensorSample], chip: list[SensorSample]
) -> dict[str, float]:
    decisions_s = window.cycles * window.buttons / (window.end - window.start)
    metrics = {"decisions_s": decisions_s} | mean_metrics(load)
    chip_powers = [sample.metrics["chip_power"] for sample in chip]
    if len(chip) < MIN_CHIP_SAMPLES or min(chip_powers) <= 0:
        return metrics
    metrics |= mean_metrics(chip)
    if decisions_s:
        metrics["uJ_per_decision"] = metrics["chip_power"] * 1e6 / decisions_s
    return metrics


def mean_metrics(samples: list[SensorSample]) -> dict[str, float]:
    values = values_by_metric(sample.metrics for sample in samples)
    return {metric: mean(values[metric]) for metric in values}


def metric_distributions(windows: list[dict[str, float]]) -> dict[str, Distribution]:
    values = values_by_metric(windows)
    return {metric: Distribution.of_trials(values[metric]) for metric in sorted(values)}


def values_by_metric(readings: Iterable[dict[str, float]]) -> dict[str, list[float]]:
    values = defaultdict(list)
    for metrics in readings:
        for metric, value in metrics.items():
            values[metric].append(value)
    return values
