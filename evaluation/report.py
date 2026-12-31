"""Write an evaluation as JSON and as Markdown."""

import json
from dataclasses import asdict
from pathlib import Path

from .metrics import Summary
from .runner import Comparison, Run

TABLE_NOTE = (
    "Times show completed holds among successes. Means include failures. "
    "Intervals are descriptive 95% Wilson intervals within each family."
)
TABLE_HEADER = (
    "|Family|Run|Holds|95%|+ / −|Median / p95 s|Timeout|Invalid|Angle °|Drift px|Overshoot px|Chatter /s|",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
)


def write_json(path: Path, value: object) -> None:
    text = json.dumps(value, indent=2, allow_nan=False, default=asdict)
    path.write_text(text + "\n")


def markdown_report(
    split: str, revision: str, comparison: Comparison, against_reference: Comparison | None = None
) -> str:
    lines = [
        f"# Thrustify · {split} v1",
        "",
        f"Revision `{revision}`",
        "",
        run_line("Incumbent", comparison.incumbent),
        run_line("Candidate", comparison.candidate),
        "",
        TABLE_NOTE,
        "",
        *TABLE_HEADER,
    ]
    for family, pair in comparison.families.items():
        changes = f"{pair.gains} / {pair.regressions}"
        lines.append(table_row(family, "incumbent", pair.incumbent, "—"))
        lines.append(table_row(family, "candidate", pair.candidate, changes))
    if against_reference is not None:
        lines += ["", "## Candidate holds on reference successes", ""]
        for family, pair in against_reference.families.items():
            solved = pair.incumbent.wins
            lines.append(f"- {family} {solved - pair.regressions}/{solved}")
    return "\n".join(lines) + "\n"


def run_line(role: str, run: Run) -> str:
    gate = "pass" if run.idle_pass else "fail"
    return (
        f"- {role} `{run.controller.name}` ran in {run.compute_s:.2f} s. "
        f"Peak 60 s drift {run.peak_idle_px} CSS px ({gate})."
    )


def table_row(family: str, role: str, summary: Summary, changes: str) -> str:
    low, high = summary.ci
    means = summary.means
    times = f"{summary.median:.2f} / {summary.p95:.2f}" if summary.wins else "—"
    return (
        f"|{family}|{role}|{summary.wins}/{summary.n}|{low:.1f}–{high:.1f}%|"
        f"{changes}|{times}|{summary.timeouts} ({summary.timeout_rate:.1%})|"
        f"{summary.invalid}|{means.angle_deg:.2f}|{means.drift_px:.3f}|"
        f"{means.overshoot_px:.2f}|{means.chatter:.3f}|"
    )
