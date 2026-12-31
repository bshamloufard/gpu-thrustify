from analysis.frames import FrameRow
from cases import BUTTON_COUNTS, WEB_BACKENDS

from .svg import INK, MUTED, document, text

SUBTITLE = "Share of expected callbacks missed (%) · darker cells indicate less consistent pacing"
METHOD_NOTE = (
    "GPU+ uses transposed FP32 gates and fused physics."
    " Each cell pools three separately initialized animation traces."
)
LIMITS_NOTE = (
    "These intervals measure browser callbacks."
    " Display presentation and panel scanout were not instrumented."
)
CLOCK_HEIGHT = 203
CELL_COLORS = [(0, "#edf5f2"), (1, "#cae5e3"), (3, "#f7dfb4"), (8, "#db795a")]
WORST_COLOR = "#8b301c"


def pacing_chart(frames: list[FrameRow]) -> str:
    clocks = sorted({(row.browser, row.hz) for row in frames})
    height = 216 + len(clocks) * CLOCK_HEIGHT
    elements = [
        text(38, 44, "Missed refresh opportunities", 28, INK, 700),
        text(38, 76, SUBTITLE, 16, MUTED),
    ]
    for buttons in BUTTON_COUNTS:
        x = column_center(buttons)
        elements.append(text(x, 120, f"{buttons:,}", 13, MUTED, 600, "middle"))
    for index, clock in enumerate(clocks):
        rows = [row for row in frames if (row.browser, row.hz) == clock]
        elements += draw_heatmap(rows, 152 + index * CLOCK_HEIGHT)
    elements += [
        text(38, height - 42, METHOD_NOTE, 14, MUTED),
        text(38, height - 18, LIMITS_NOTE, 14, MUTED),
    ]
    title = "Missed refresh opportunities by browser clock and workload"
    return document(1180, height, title, elements)


def column_center(buttons: int) -> int:
    return 199 + BUTTON_COUNTS.index(buttons) * 74


def draw_heatmap(frames: list[FrameRow], top: int) -> list[str]:
    heading = f"{frames[0].browser.capitalize()}  /  {frames[0].hz} Hz"
    elements = [text(38, top, heading, 17, INK, 650)]
    for index, label in enumerate(WEB_BACKENDS.values()):
        elements.append(text(38, top + 32 + index * 37, label, 14, INK, 600))
    for row in frames:
        x = column_center(row.buttons)
        y = top + 27 + list(WEB_BACKENDS).index(row.backend) * 37
        missed = row.missed_fraction * 100
        color = cell_color(missed)
        ink = "#fff" if color == WORST_COLOR else INK
        elements += [
            f'<rect x="{x - 35}" y="{y - 16}" width="70" height="33" rx="3" fill="{color}"/>',
            text(x, y + 5, f"{missed:.1f}", 14, ink, 500, "middle"),
        ]
    return elements


def cell_color(missed_percent: float) -> str:
    for highest_percent, color in CELL_COLORS:
        if missed_percent <= highest_percent:
            return color
    return WORST_COLOR
