"""Build the native benchmark and compare two controllers on identical flights."""

import argparse
import gzip
import platform
import subprocess
import time
from pathlib import Path

from evaluation.report import markdown_report, write_json
from evaluation.runner import BENCH, Controller, Suite, record_run
from evaluation.seal import open_final_suite
from evaluation.toolchain import cargo_build, command_output, is_checkout, revision

SOURCES = ("src", "Cargo.*", "evaluate.py", "evaluation")


def main() -> None:
    parser = argument_parser()
    args = parser.parse_args()
    cargo_build("--bin", "bench")
    if args.verify:
        verify_tape(args.verify)
        return
    try:
        candidate = Controller.read(args.candidate)
        incumbent = Controller.read(args.incumbent)
    except OSError as error:
        parser.error(str(error))
    suite = Suite(args.split)
    if args.seal:
        try:
            suite = open_final_suite(args.seal, candidate, incumbent)
        except ValueError as error:
            parser.error(str(error))
    folder = args.out or Path("runs") / str(time.time_ns())
    evaluate(candidate, incumbent, suite, folder)


def argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", default="reference")
    parser.add_argument("--incumbent", default="off")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--split", choices=["dev", "validation", "stress"], default="dev")
    mode.add_argument(
        "--seal", type=Path, help="Release only. Frozen comparison manifest with external seed."
    )
    mode.add_argument("--verify", type=Path)
    parser.add_argument("--out", type=Path)
    return parser


def verify_tape(tape: Path) -> None:
    with gzip.open(tape) as flights:
        subprocess.run([BENCH, "verify"], input=flights.read(), check=True)


def evaluate(candidate: Controller, incumbent: Controller, suite: Suite, folder: Path) -> None:
    commit = revision()
    environment = describe_environment(suite, commit)
    incumbent_run = record_run(incumbent, suite, folder / "incumbent")
    candidate_run = record_run(candidate, suite, folder / "candidate")
    comparison = candidate_run.against(incumbent_run)
    summary = {
        **environment,
        "incumbent": incumbent_run.to_json(),
        "candidate": candidate_run.to_json(),
        "families": comparison.families,
    }
    against_reference = None
    if suite.manifest_sha256:
        reference_run = record_run(Controller("reference"), suite, folder / "reference")
        against_reference = candidate_run.against(reference_run)
        summary["reference"] = reference_run.to_json()
        summary["against_reference"] = against_reference.families
        summary["manifest_sha256"] = suite.manifest_sha256
    write_json(folder / "summary.json", summary)
    report = markdown_report(suite.name, commit, comparison, against_reference)
    (folder / "report.md").write_text(report)
    print(report, folder)


def describe_environment(suite: Suite, commit: str) -> dict[str, str | None]:
    changes = None
    if is_checkout():
        changes = command_output("git", "status", "--porcelain", "--", *SOURCES)
    return {
        "split": suite.name,
        "revision": commit,
        "source_diff": changes,
        "rust": command_output("rustc", "--version"),
        "host": platform.platform(),
    }


if __name__ == "__main__":
    main()
