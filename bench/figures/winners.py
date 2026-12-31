from collections.abc import Callable
from itertools import product
from operator import attrgetter

from analysis.app import AppRow
from analysis.compute import Comparison, ComputeRow
from analysis.frames import FrameRow
from cases import BROWSERS, BUTTON_COUNTS, OPERATIONS, SWEEP, WEB_BACKENDS


def winners(
    compute: list[ComputeRow],
    comparisons: list[Comparison],
    frames: list[FrameRow],
    app: list[AppRow],
) -> str:
    lines = [
        "# Measured workload winners",
        "",
        "Cells show the lowest browser median in microseconds for the entire group,"
        " followed by the backend. GPU+ uses packed FP32 weights and fused physics."
        " ARM64 is included separately in [the comparison CSV](fastest.csv).",
        "",
        *latency_tables(comparisons),
        "## Rendering with simulation",
        "",
        "Each entry lists all backends that sustained the requested cadence under the"
        " stated smoothness test. This avoids ranking differences below the display"
        " interval as speedups.",
        "",
        *rendering_table(frames, smooth_backends),
        "",
        "### Highest measured median callback rate",
        "",
        "Short traces can run slightly above the nominal rate due to timer jitter."
        " Treat small differences as ties. See [the pacing data](frames.csv) for misses"
        " and tails.",
        "",
        *rendering_table(frames, highest_rate),
        "",
        "## Single button and jet failures",
        "",
        *flight_table(app, compute),
        "",
        "The opt build uses packed SIMD. The complete verifier also checks missing lift,"
        " runs the rescue solver when needed and copies replay paths. Only the CPU"
        " implements that contract.",
        "",
    ]
    return "\n".join(lines)


def latency_tables(comparisons: list[Comparison]) -> list[str]:
    lines = []
    for browser, serial in product(BROWSERS, [False, True]):
        execution = "a GPU wait after each operation" if serial else "batched execution"
        lines += [
            f"## {browser.capitalize()} with {execution}",
            "",
            "| Buttons | Inference | Physics | Combined |",
            "|---:|---:|---:|---:|",
        ]
        for buttons in BUTTON_COUNTS:
            case = browser, serial, buttons
            cells = [
                f"{row.medians_us[row.web_winner]:,.3f} {WEB_BACKENDS[row.web_winner]}"
                for row in comparisons
                if (row.browser, row.serial, row.buttons) == case
            ]
            if len(cells) == len(OPERATIONS):
                lines.append(table_row([str(buttons), *cells]))
        lines.append("")
    return lines


def rendering_table(frames: list[FrameRow], describe: Callable[[list[FrameRow]], str]) -> list[str]:
    clocks = sorted({(row.browser, row.hz) for row in frames})
    labels = [f"{browser.capitalize()} {hz} Hz" for browser, hz in clocks]
    lines = [f"| Buttons | {' | '.join(labels)} |", "|---:|" + "---|" * len(clocks)]
    for buttons in BUTTON_COUNTS:
        cells = [str(buttons)]
        for clock in clocks:
            case = *clock, buttons
            rows = [row for row in frames if (row.browser, row.hz, row.buttons) == case]
            cells.append(describe(rows))
        lines.append(table_row(cells))
    return lines


def smooth_backends(rows: list[FrameRow]) -> str:
    smooth = {row.backend for row in rows if row.smooth}
    labels = [label for name, label in WEB_BACKENDS.items() if name in smooth]
    return ", ".join(labels) or "None"


def highest_rate(rows: list[FrameRow]) -> str:
    if not rows:
        return "—"
    fastest = max(rows, key=attrgetter("fps.p50"))
    return f"{fastest.fps.p50:.1f} {WEB_BACKENDS[fastest.backend]}"


def flight_table(app: list[AppRow], compute: list[ComputeRow]) -> list[str]:
    lines = [
        "| Browser | Interactive step ×4 | Scored 256, pilot only | Complete 256 verification |",
        "|---|---:|---:|---:|",
    ]
    for browser in BROWSERS:
        case = "core", browser, SWEEP.name
        builds = [row for row in app if row.browser == browser]
        sweeps = [row for row in compute if (row.stage, row.browser, row.op) == case]
        if not builds or not sweeps:
            continue
        step = min(builds, key=attrgetter("step4_us.p50"))
        sweep = min(sweeps, key=attrgetter("us.p50"))
        verification = min(builds, key=attrgetter("verify_ms.p50"))
        cells = [
            browser.capitalize(),
            f"{step.step4_us.p50:.2f} µs {step.backend}",
            f"{sweep.us.p50 / 1000:.2f} ms {WEB_BACKENDS[sweep.backend]}",
            f"{verification.verify_ms.p50:.2f} ms {verification.backend}",
        ]
        lines.append(table_row(cells))
    return lines


def table_row(cells: list[str]) -> str:
    return f"| {' | '.join(cells)} |"
