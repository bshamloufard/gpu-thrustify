"""Draw the figures and write winners.md from the summary.json of a run."""

import json
import sys
from pathlib import Path

from analysis.app import AppRow
from analysis.compute import ComputeRow, compare_backends
from analysis.frames import FrameRow
from cases import OPERATIONS
from figures.latency_chart import latency_chart
from figures.pacing_chart import pacing_chart
from figures.winners import winners


def draw_charts(folder: Path) -> None:
    summary = json.loads((folder / "summary.json").read_text())
    compute = [ComputeRow.parse(row) for row in summary["compute"]]
    frames = [FrameRow.parse(row) for row in summary["frames"]]
    app = [AppRow.parse(row) for row in summary["app"]]
    comparisons = compare_backends(compute)

    for operation in OPERATIONS:
        chart = latency_chart(comparisons, operation)
        (folder / f"{operation.name}.svg").write_text(chart)
    (folder / "pacing.svg").write_text(pacing_chart(frames))
    (folder / "winners.md").write_text(winners(compute, comparisons, frames, app))


if __name__ == "__main__":
    draw_charts(Path(sys.argv[1]))
