"""Compare frozen compact pilots with both shipped pilots on public flights."""

import argparse
import gzip
from itertools import product
from pathlib import Path

from thrustify.wasm_benchmark import PUBLIC_SUITES, Benchmark

from evaluation.metrics import PairedSummary
from evaluation.report import markdown_report, write_json
from evaluation.runner import Run
from evaluation.toolchain import command_output, revision

PILOTS = {
    "tiny": Path("web/tiny.js"),
    "pilot": Path("models/pilot.bin"),
    "micro": Path("models/micro.mjs"),
    "mirror": Path("models/mirror.bin"),
}


def measure(folder: Path, split: str) -> None:
    benchmark = Benchmark(folder, split)
    runs, pilots = {}, {}
    for name, path in PILOTS.items():
        weights = path.read_bytes()
        run = benchmark.score(str(path), weights, folder / name)
        runs[name] = run
        pilots[name] = {
            **run.to_json(),
            "raw_bytes": len(weights),
            "gzip_bytes": len(gzip.compress(weights, 9, mtime=0)),
        }
        print(f"{name} {run.wins}/{len(run.episodes)} {split}", flush=True)
    benchmark.verify(folder.glob("*/*.json.gz"))
    summary = {
        "split": split,
        "revision": revision(),
        "node": command_output("node", "--version"),
        "rust": command_output("rustc", "--version"),
        "pilots": pilots,
        "comparisons": compare_pilots(runs, split, folder),
    }
    write_json(folder / "summary.json", summary)


def compare_pilots(
    runs: dict[str, Run], split: str, folder: Path
) -> dict[str, dict[str, PairedSummary]]:
    comparisons = {}
    for candidate, incumbent in product(("micro", "mirror"), ("tiny", "pilot")):
        name = f"{candidate}-vs-{incumbent}"
        comparison = runs[candidate].against(runs[incumbent])
        report = markdown_report(split, revision(), comparison)
        (folder / f"{name}.md").write_text(report)
        comparisons[name] = comparison.families
    return comparisons


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--split", choices=PUBLIC_SUITES, default="dev")
    args = parser.parse_args()
    measure(args.out, args.split)
