"""Compare frozen compact pilots with both shipped pilots on public flights."""

import argparse
import gzip
import json
import subprocess
from pathlib import Path

from benchmark import PUBLIC_SUITES, Benchmark
from experiment import revision

PILOTS = {
    "tiny": Path("web/tiny.js"),
    "pilot": Path("models/pilot.bin"),
    "micro": Path("models/micro.mjs"),
    "mirror": Path("models/mirror.bin"),
}


def measure(folder: Path, split: str):
    benchmark = Benchmark(folder, split)
    runs = {}
    for name, path in PILOTS.items():
        payload = path.read_bytes()
        run = benchmark.score(folder / name, str(path), payload)
        run.metadata.update(
            raw_bytes=len(payload), gzip_bytes=len(gzip.compress(payload, 9, mtime=0))
        )
        runs[name] = run
        print(f"{name} {run.wins}/{len(run.episodes)} {split}", flush=True)
    benchmark.verify(folder.glob("*/*.json.gz"))
    summary = {
        "split": split,
        "revision": revision(),
        "node": subprocess.check_output(["node", "--version"], text=True).strip(),
        "rust": subprocess.check_output(["rustc", "--version"], text=True).strip(),
        "pilots": {name: run.metadata for name, run in runs.items()},
        "comparisons": {},
    }
    for candidate in ("micro", "mirror"):
        for incumbent in ("tiny", "pilot"):
            label = f"{candidate}-vs-{incumbent}"
            summary["comparisons"][label] = runs[candidate].write_comparison(
                runs[incumbent], folder / f"{label}.md", split, summary["revision"]
            )
    (folder / "summary.json").write_text(
        json.dumps(summary, indent=2, allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--split", choices=PUBLIC_SUITES, default="dev")
    args = parser.parse_args()
    measure(args.out, args.split)
