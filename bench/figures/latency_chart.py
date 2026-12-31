import math
from dataclasses import dataclass
from itertools import product

from analysis.compute import Comparison
from cases import BROWSERS, BUTTON_COUNTS, COMBINED, INFERENCE, PHYSICS, Workload

from .svg import INK, MUTED, document, line, text

SUBTITLE = (
    "Median µs per operation across all buttons · lower is faster"
    " · both axes use logarithmic scales"
)
FOOTNOTE = (
    "Dashed vertical line marks the first tested GPU+ median below packed SIMD."
    " Short blocks use the same number of operations on CPU and GPU."
)
FIGURES = {
    INFERENCE: ("One GRU decision", range(-1, 6)),
    PHYSICS: ("One physics tick", range(-2, 5)),
    COMBINED: ("One decision and four physics ticks", range(-1, 6)),
}


@dataclass(frozen=True)
class Curve:
    backend: str
    legend: str
    legend_x: int
    color: str
    width: float = 1.7
    attributes: str = ""


WEB_CURVES = [
    Curve("wasm", "Wasm", 46, "#86a5c8"),
    Curve("simd", "Packed SIMD", 210, "#004dbb", width=2.9),
    Curve("gpu", "WebGPU", 444, "#e6a050"),
    Curve("gpu-pair", "Packed + fused GPU", 641, "#b33412", width=2.9),
]
NATIVE_CURVE = Curve("native", "Native Rust", 965, "#555975", attributes=' stroke-dasharray="4 4"')


@dataclass(frozen=True)
class Panel:
    width = 490
    height = 224

    left: int
    top: int
    powers: range

    @property
    def right(self) -> int:
        return self.left + self.width

    @property
    def bottom(self) -> int:
        return self.top + self.height

    def x(self, buttons: int) -> float:
        columns = len(BUTTON_COUNTS) - 1
        return self.left + math.log2(buttons) * self.width / columns

    def y(self, us: float) -> float:
        low, high = self.powers[0], self.powers[-1]
        return self.top + self.height * (high - math.log10(us)) / (high - low)


def latency_chart(comparisons: list[Comparison], operation: Workload) -> str:
    title, powers = FIGURES[operation]
    elements = [
        text(44, 35, "THRUSTIFY   /   APPLE M1 PRO", 13, MUTED, 650),
        text(44, 76, title, 30, INK, 700),
        text(44, 107, SUBTITLE, 16, MUTED),
    ]
    for curve in [*WEB_CURVES, NATIVE_CURVE]:
        elements += [
            line(curve.legend_x, 141, curve.legend_x + 32, 141, curve.color, 3),
            text(curve.legend_x + 42, 146, curve.legend, 15),
        ]
    for (column, browser), serial in product(enumerate(BROWSERS), [False, True]):
        case = operation.name, browser, serial
        cells = [cell for cell in comparisons if (cell.op, cell.browser, cell.serial) == case]
        if cells:
            panel = Panel(92 + 600 * column, 218 + 330 * serial, powers)
            elements += draw_panel(panel, cells)
    elements += [
        text(44, 840, "Horizontal axis  /  independent buttons", 14, INK, 600),
        text(44, 864, FOOTNOTE, 14, MUTED),
    ]
    return document(1240, 886, f"{title} on Apple M1 Pro", elements, scalable=True)


def draw_panel(panel: Panel, comparisons: list[Comparison]) -> list[str]:
    browser, serial = comparisons[0].browser, comparisons[0].serial
    synchronization = "Wait after each operation" if serial else "Batched"
    heading = f"{browser.capitalize()}   /   {synchronization}"
    leads = [
        comparison.buttons
        for comparison in comparisons
        if comparison.medians_us["gpu-pair"] < comparison.medians_us["simd"]
    ]
    lead = f"GPU+ first leads at {leads[0]:,}" if leads else "No GPU+ lead"
    elements = [
        text(panel.left - 47, panel.top - 25, heading, 17, INK, 650),
        text(panel.right, panel.top - 25, lead, 13, MUTED, 500, "end"),
        *draw_grid(panel),
    ]
    if leads:
        x = panel.x(leads[0])
        dashes = 'stroke-dasharray="4 5"'
        elements.append(line(x, panel.top, x, panel.bottom, "#ac8378", 1.5, dashes))
    for curve in [NATIVE_CURVE, *WEB_CURVES]:
        if all(curve.backend in comparison.medians_us for comparison in comparisons):
            elements += draw_curve(panel, curve, comparisons)
    return elements


def draw_grid(panel: Panel) -> list[str]:
    elements = []
    for power in panel.powers:
        us = 10**power
        y = panel.y(us)
        elements += [
            line(panel.left, y, panel.right, y),
            text(panel.left - 11, y + 4, f"{us:,}", 12, MUTED, anchor="end"),
        ]
    for buttons in BUTTON_COUNTS[::2]:
        x = panel.x(buttons)
        elements += [
            line(x, panel.top, x, panel.bottom, "#edf0f4"),
            text(x, panel.bottom + 22, f"{buttons:,}", 12, MUTED, anchor="middle"),
        ]
    return elements


def draw_curve(panel: Panel, curve: Curve, comparisons: list[Comparison]) -> list[str]:
    points = []
    circles = []
    for comparison in comparisons:
        us = comparison.medians_us[curve.backend]
        x = f"{panel.x(comparison.buttons):.1f}"
        y = f"{panel.y(us):.2f}"
        points.append(f"{x},{y}")
        circles.append(
            f'<circle cx="{x}" cy="{y}" r="{curve.width + 0.7}" stroke="{curve.color}"'
            f' fill="white" stroke-width="1.5"><title>{curve.legend} · '
            f"{comparison.buttons} buttons · {us:.3f} µs</title></circle>"
        )
    path = " ".join(points)
    polyline = (
        f'<polyline fill="none" stroke="{curve.color}" stroke-width="{curve.width}"'
        f' points="{path}"{curve.attributes}/>'
    )
    return [polyline, *circles]
