"""Build the native benchmark and compare two controllers on identical flights."""

import argparse
import gzip
import hashlib
import json
import platform
import subprocess
import time
from pathlib import Path

from evaluation.metrics import compare
from evaluation.report import report
from evaluation.runner import BENCH, Controller, Suite, execute, validate_seal


def command(*args: str) -> str:
    return subprocess.check_output(args, text=True).strip()


def argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", default="reference")
    parser.add_argument("--incumbent", default="off")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--split", choices=["dev", "validation", "stress"], default="dev")
    mode.add_argument(
        "--seal",
        type=Path,
        help="Release only. Frozen comparison manifest with external seed.",
    )
    mode.add_argument("--verify", type=Path)
    parser.add_argument("--out", type=Path)
    return parser


def _environment(split: str, revision: str, checkout: bool) -> dict:
    changes = None
    if checkout:
        sources = ("src", "Cargo.*", "evaluate.py", "evaluation")
        changes = command("git", "status", "--porcelain", "--", *sources)
    return {
        "split": split,
        "revision": revision,
        "source_diff": changes,
        "rust": command("rustc", "--version"),
        "host": platform.platform(),
    }


def _write_report(folder: Path, data: dict) -> None:
    summary = json.dumps(data, indent=2, allow_nan=False)
    (folder / "summary.json").write_text(summary + "\n")
    markdown = report(data)
    (folder / "report.md").write_text(markdown)
    print(markdown, folder)


def main() -> None:
    parser = argument_parser()
    args = parser.parse_args()
    subprocess.run(
        ["cargo", "build", "--release", "--locked", "--bin", "bench"], check=True
    )
    if args.verify:
        with gzip.open(args.verify) as replay:
            subprocess.run([BENCH, "verify"], input=replay.read(), check=True)
        return
    folder = args.out or Path("runs") / str(time.time_ns())
    checkout = Path(".git").exists()
    revision = command("git", "rev-parse", "HEAD") if checkout else "source-archive"
    try:
        candidate = Controller.read(args.candidate)
        incumbent = Controller.read(args.incumbent)
    except OSError as error:
        parser.error(str(error))

    suite = Suite(args.split)
    if args.seal:
        if not checkout or command("git", "status", "--porcelain"):
            parser.error("The final suite requires a clean frozen checkout")
        if candidate.weights is None or incumbent.weights is None:
            parser.error("Specify both frozen model files for release evaluation")
        sealed = args.seal.read_bytes()
        try:
            manifest = json.loads(sealed)
            seed = validate_seal(manifest, revision, candidate.digest, incumbent.digest)
        except ValueError as error:
            parser.error(str(error))
        suite = Suite("final", seed)

    data = _environment(suite.name, revision, checkout)
    incumbent_rows, data["incumbent"] = execute(incumbent, suite, folder / "incumbent")
    candidate_rows, data["candidate"] = execute(candidate, suite, folder / "candidate")
    data["families"] = compare(candidate_rows, incumbent_rows)
    if args.seal:
        reference_rows, data["reference"] = execute(
            Controller("reference"), suite, folder / "reference"
        )
        data["against_reference"] = compare(candidate_rows, reference_rows)
        data["manifest_sha256"] = hashlib.sha256(sealed).hexdigest()
    _write_report(folder, data)


if __name__ == "__main__":
    main()
