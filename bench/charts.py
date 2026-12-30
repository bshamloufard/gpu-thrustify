"""Standalone scientific figures and sortable-by-workload tables."""

from __future__ import annotations

import json
import math
from pathlib import Path

from analyze import BROWSERS, LABEL, NAMES, NS, OPS

COLORS = {
    "native": "#555975",
    "wasm": "#86a5c8",
    "simd": "#004dbb",
    "gpu": "#e6a050",
    "gpu-pair": "#b33412",
}
LEGEND = {
    "native": "Native Rust",
    "wasm": "Wasm",
    "simd": "Packed SIMD",
    "gpu": "WebGPU",
    "gpu-pair": "Packed + fused GPU",
}
INK = "#172c3e"
DIM = "#536476"


def text(x, y, label, size=13, color=INK, weight=400, align="start"):
    return f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" font-weight="{weight}" text-anchor="{align}">{label}</text>'


def line(x, y, a, b, color="#dce2e7", width=1, style=""):
    return f'<line x1="{x}" y1="{y}" x2="{a}" y2="{b}" stroke="{color}" stroke-width="{width}" {style}/>'


def figure(data, op):
    title = {
        "combined": "One decision and four physics ticks",
        "inference": "One GRU decision",
        "physics": "One physics tick",
    }[op]
    s = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="886" viewBox="0 0 1240 886" font-family="system-ui, sans-serif">',
        f"<title>{title} on Apple M1 Pro</title>",
        '<rect width="1240" height="886" fill="#fff"/>',
        text(44, 35, "THRUSTIFY   /   APPLE M1 PRO", 13, DIM, 650),
        text(44, 76, title, 30, INK, 700),
        text(
            44,
            107,
            "Median µs per operation across all buttons · lower is faster · both axes use logarithmic scales",
            16,
            DIM,
        ),
    ]
    for k, x in zip([*NAMES, "native"], [46, 210, 444, 641, 965]):
        s += [line(x, 141, x + 32, 141, COLORS[k], 3), text(x + 42, 146, LEGEND[k], 15)]
    rows = [r for r in data["comparisons"] if r["op"] == op]
    lo, hi = (-2, 4) if op == "physics" else (-1, 5)
    for col, b in enumerate(BROWSERS):
        for row, serial in enumerate([False, True]):
            left = 92 + 600 * col
            top = 218 + 330 * row
            width = 490
            height = 224

            def x(n):
                return left + math.log2(n) * width / 12

            def y(val):
                return top + height * (hi - math.log10(val)) / (hi - lo)

            cells = sorted(
                [r for r in rows if r["browser"] == b and r["serial"] == serial],
                key=lambda r: r["buttons"],
            )
            if not cells:
                continue
            faster = [r["buttons"] for r in cells if r["gpu-pair"] < r["simd"]]
            cross = f"GPU+ first leads at {faster[0]:,}" if faster else "No GPU+ lead"
            s += [
                text(
                    left - 47,
                    top - 25,
                    b.capitalize()
                    + ("   /   Wait after each operation" if serial else "   /   Batched"),
                    17,
                    INK,
                    650,
                ),
                text(left + width, top - 25, cross, 13, DIM, 500, "end"),
            ]
            for power in range(lo, hi + 1):
                v = 10**power
                yy = y(v)
                s += [
                    line(left, yy, left + width, yy),
                    text(left - 11, yy + 4, f"{v:,}", 12, DIM, 400, "end"),
                ]
            for n in NS[::2]:
                xx = x(n)
                s += [
                    line(xx, top, xx, top + height, "#edf0f4"),
                    text(xx, top + height + 22, f"{n:,}", 12, DIM, 400, "middle"),
                ]
            if faster:
                xx = x(faster[0])
                s += [line(xx, top, xx, top + height, "#ac8378", 1.5, 'stroke-dasharray="4 5"')]
            for k in ["native", *NAMES]:
                if not all(k in r for r in cells):
                    continue
                color = COLORS[k]
                w = 2.9 if k in ["gpu-pair", "simd"] else 1.7
                points = " ".join(f"{x(r['buttons']):.1f},{y(r[k]):.2f}" for r in cells)
                dash = ' stroke-dasharray="4 4"' if k == "native" else ""
                s += [
                    f'<polyline fill="none" stroke="{color}" stroke-width="{w}" points="{points}"{dash}/>'
                ]
                for r in cells:
                    n = r["buttons"]
                    s += [
                        f'<circle cx="{x(n):.1f}" cy="{y(r[k]):.2f}" r="{w + 0.7}" stroke="{color}" fill="white" stroke-width="1.5"><title>{LEGEND[k]} · {n} buttons · {r[k]:.3f} µs</title></circle>'
                    ]
    s += [
        text(44, 840, "Horizontal axis  /  independent buttons", 14, INK, 600),
        text(
            44,
            864,
            "Dashed vertical line marks the first tested GPU+ median below packed SIMD. Short blocks use the same number of operations on CPU and GPU.",
            14,
            DIM,
        ),
        "</svg>",
    ]
    return "".join(s)


def frame_figure(data):
    groups = sorted({(r["browser"], r["hz"]) for r in data["frames"]})
    h = 216 + len(groups) * 203
    s = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="1180" height="{h}" font-family="system-ui, sans-serif">',
        "<title>Missed refresh opportunities by browser clock and workload</title>",
        f'<rect width="1180" height="{h}" fill="#fff"/>',
        text(38, 44, "Missed refresh opportunities", 28, INK, 700),
        text(
            38,
            76,
            "Share of expected callbacks missed (%) · darker cells indicate less consistent pacing",
            16,
            DIM,
        ),
    ]
    for i, n in enumerate(NS):
        s.append(text(199 + i * 74, 120, f"{n:,}", 13, DIM, 600, "middle"))
    for group, (b, hz) in enumerate(groups):
        t = group * 203 + 152
        s.append(text(38, t, b.capitalize() + f"  /  {hz} Hz", 17, INK, 650))
        for i, name in enumerate(NAMES):
            s.append(text(38, t + 32 + i * 37, LABEL[name], 14, INK, 600))
        for r in data["frames"]:
            if (r["browser"], r["hz"]) != (b, hz):
                continue
            x = 199 + NS.index(r["buttons"]) * 74
            y = t + 27 + NAMES.index(r["backend"]) * 37
            v = r["missed_fraction"] * 100
            bg = (
                "#edf5f2"
                if not v
                else "#cae5e3"
                if v <= 1
                else "#f7dfb4"
                if v <= 3
                else "#db795a"
                if v <= 8
                else "#8b301c"
            )
            s += [
                f'<rect x="{x - 35}" y="{y - 16}" width="70" height="33" rx="3" fill="{bg}"/>',
                text(x, y + 5, f"{v:.1f}", 14, "#fff" if v > 8 else INK, 500, "middle"),
            ]
    s += [
        text(
            38,
            h - 42,
            "GPU+ uses transposed FP32 gates and fused physics. Each cell pools three separately initialized animation traces.",
            14,
            DIM,
        ),
        text(
            38,
            h - 18,
            "These intervals measure browser callbacks. Display presentation and panel scanout were not instrumented.",
            14,
            DIM,
        ),
        "</svg>",
    ]
    return "".join(s)


def table(data):
    parts = [
        "# Measured workload winners\n",
        "Cells show the lowest browser median in microseconds for the entire group, followed by the backend. GPU+ uses packed FP32 weights and fused physics. ARM64 is included separately in [the comparison CSV](fastest.csv).\n",
    ]
    for browser in BROWSERS:
        for serial in [False, True]:
            parts += [
                "## "
                + browser.capitalize()
                + (" with a GPU wait after each operation" if serial else " with batched execution")
                + "\n",
                "| Buttons | Inference | Physics | Combined |",
                "|---:|---:|---:|---:|",
            ]
            for n in NS:
                cells = [str(n)]
                for op in OPS[:3]:
                    row = next(
                        (
                            r
                            for r in data["comparisons"]
                            if r["browser"] == browser
                            and r["op"] == op
                            and r["buttons"] == n
                            and r["serial"] == serial
                        ),
                        None,
                    )
                    if row:
                        k = row["web_winner"]
                        cells.append(f"{row[k]:,.3f} {LABEL[k]}")
                if len(cells) == 4:
                    parts += ["| " + " | ".join(cells) + " |"]
            parts += [""]
    parts += [
        "## Rendering with simulation\n",
        "Each entry lists all backends that sustained the requested cadence under the stated smoothness test. This avoids ranking differences below the display interval as speedups.\n",
    ]
    groups = sorted({(r["browser"], r["hz"]) for r in data["frames"]})
    parts += [
        "| Buttons | " + " | ".join(f"{b.capitalize()} {hz} Hz" for b, hz in groups) + " |",
        "|---:|" + "---|" * len(groups),
    ]
    for n in NS:
        row = [str(n)]
        for b, hz in groups:
            good = {
                r["backend"]
                for r in data["frames"]
                if (r["browser"], r["hz"], r["buttons"]) == (b, hz, n) and r["smooth"]
            }
            row.append(", ".join(LABEL[k] for k in NAMES if k in good) or "None")
        parts += ["| " + " | ".join(row) + " |"]
    parts += [
        "",
        "### Highest measured median callback rate",
        "",
        "Short traces can run slightly above the nominal rate due to timer jitter. Treat small differences as ties. See [the pacing data](frames.csv) for misses and tails.",
        "",
        "| Buttons | " + " | ".join(f"{b.capitalize()} {hz} Hz" for b, hz in groups) + " |",
        "|---:|" + "---|" * len(groups),
    ]
    for n in NS:
        row = [str(n)]
        for b, hz in groups:
            candidates = [
                r for r in data["frames"] if (r["browser"], r["hz"], r["buttons"]) == (b, hz, n)
            ]
            best = max(candidates, key=lambda r: r["fps"]["p50"], default=None)
            row.append(f"{best['fps']['p50']:.1f} {LABEL[best['backend']]}" if best else "—")
        parts += ["| " + " | ".join(row) + " |"]
    parts += [
        "",
        "## Single button and jet failures\n",
        "| Browser | Interactive step ×4 | Scored 256, pilot only | Complete 256 verification |",
        "|---|---:|---:|---:|",
    ]
    for b in BROWSERS:
        a = [r for r in data["app"] if r["browser"] == b]
        sw = [
            r
            for r in data["compute"]
            if r["stage"] == "core" and r["browser"] == b and r["op"] == "sweep"
        ]
        if not a or not sw:
            continue
        step = min(a, key=lambda q: q["step4_us"]["p50"])
        verify = min(a, key=lambda q: q["verify_ms"]["p50"])
        best = min(sw, key=lambda q: q["us"]["p50"])
        parts.append(
            f"| {b.capitalize()} | {step['step4_us']['p50']:.2f} µs {step['backend']} | {best['us']['p50'] / 1000:.2f} ms {LABEL[best['backend']]} | {verify['verify_ms']['p50']:.2f} ms {verify['backend']} |"
        )
    parts += [
        "",
        "The opt build uses packed SIMD. The complete verifier also checks missing lift, runs the rescue solver when needed and copies replay paths. Only the CPU implements that contract.",
        "",
    ]
    return "\n".join(parts)


def charts(path: Path, data):
    for op in OPS[:3]:
        (path / f"{op}.svg").write_text(figure(data, op))
    (path / "pacing.svg").write_text(frame_figure(data))
    (path / "winners.md").write_text(table(data))


if __name__ == "__main__":
    import sys

    root = Path(sys.argv[1])
    charts(root, json.loads((root / "summary.json").read_text()))
