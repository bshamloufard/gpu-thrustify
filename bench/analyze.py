"""Summarize the raw records of a run in summary.json and CSV files."""

import json
import sys
from pathlib import Path

from analysis.app import app_rows
from analysis.compute import compare_backends, compute_rows, overheads_us
from analysis.energy import energy_rows
from analysis.frames import clock_rows, frame_rows
from analysis.tables import to_json, write_csv
from analysis.validation import parity_rows, validation_flags


def summarize(folder: Path) -> None:
    tables = {
        "compute": compute_rows(folder),
        "app": app_rows(folder),
        "frames": frame_rows(folder, "frames"),
        "sustained": frame_rows(folder, "sustained"),
        "energy": energy_rows(folder),
    }
    comparisons = compare_backends(tables["compute"])
    flags = validation_flags(folder)
    summary = {
        "machine": json.loads((folder / "machine.json").read_text()),
        **tables,
        "flags": flags,
        "overheads_us": overheads_us(folder),
        "parity": parity_rows(folder),
        "clocks": clock_rows(folder),
        "comparisons": comparisons,
    }
    text = json.dumps(summary, indent=2, allow_nan=False, default=to_json)
    (folder / "summary.json").write_text(text)
    for name, rows in tables.items():
        write_csv(folder / f"{name}.csv", rows)
    write_csv(folder / "fastest.csv", comparisons)
    print("Flags", flags)


if __name__ == "__main__":
    summarize(Path(sys.argv[1]))
