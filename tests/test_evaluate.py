"""Check the v1 evaluator against archived flights without generating new trials."""

import gzip
import hashlib
import json
import unittest
from dataclasses import asdict, replace
from io import BytesIO, StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from unittest.mock import patch

from evaluation.episode import Episode, Measurements
from evaluation.metrics import PairedSummary, Summary, compare, summarize
from evaluation.report import markdown_report
from evaluation.runner import Comparison, Controller, Run, Suite, save_episode
from evaluation.seal import read_seed

DEVELOPMENT = Path("evidence/development")


def read_episodes(path: Path) -> list[Episode]:
    with gzip.open(path) as flights:
        return [Episode.from_record(json.loads(flight)) for flight in flights]


def read_run(record: dict) -> Run:
    return Run(
        controller=Controller(record["controller"]),
        episodes=[],
        compute_s=record["compute_s"],
        peak_idle_px=record["peak_idle_px"],
        trace_sha256=record["trace_sha256"],
    )


def read_summary(record: dict) -> Summary:
    return Summary(**{**record, "means": Measurements(**record["means"])})


def read_comparison(summary: dict) -> Comparison:
    families = {}
    for family, pair in summary["families"].items():
        families[family] = PairedSummary(
            gains=pair["gains"],
            regressions=pair["regressions"],
            candidate=read_summary(pair["candidate"]),
            incumbent=read_summary(pair["incumbent"]),
        )
    return Comparison(read_run(summary["incumbent"]), read_run(summary["candidate"]), families)


class SealTests(unittest.TestCase):
    MANIFEST = {"revision": "a", "candidate_sha256": "b", "incumbent_sha256": "c", "seed": 7}

    def test_a_matching_manifest_gives_the_seed(self):
        self.assertEqual(read_seed(self.MANIFEST, "a", "b", "c"), b"7")

    def test_a_changed_revision_or_model_is_rejected(self):
        for field in ("revision", "candidate_sha256", "incumbent_sha256"):
            with self.assertRaisesRegex(ValueError, "revision and model"):
                read_seed({**self.MANIFEST, field: "changed"}, "a", "b", "c")

    def test_a_missing_or_invalid_seed_is_rejected(self):
        for seed in (None, 0, -1, True, 1.5, 2**64):
            with self.assertRaisesRegex(ValueError, "seed"):
                read_seed({**self.MANIFEST, "seed": seed}, "a", "b", "c")


class OutcomeTests(unittest.TestCase):
    def test_impossible_measurements_are_rejected(self):
        outcome = read_episodes(DEVELOPMENT / "candidate.jsonl.gz")[0].outcome
        for field, value in (
            ("invalid", True),
            ("invalid", 0),
            ("success", 1),
            ("settled", 239),
            ("settled", 1201),
            ("longest_hold", 239),
            ("longest_hold", 1201),
            ("blocked_steps", -1),
            ("blocked_steps", False),
            ("drift_px", float("nan")),
            ("error_px", True),
        ):
            change: dict[str, Any] = {field: value}
            with self.subTest(**change), self.assertRaises(ValueError):
                replace(outcome, **change)


class RosterTests(unittest.TestCase):
    def setUp(self):
        self.episodes = read_episodes(DEVELOPMENT / "candidate.jsonl.gz")[:2]

    @patch("evaluation.runner.subprocess.check_output", return_value=b'[["throw",2]]')
    def test_an_incomplete_or_reordered_roster_is_rejected(self, _):
        suite = Suite("dev")
        first, second = self.episodes
        suite.check_roster([first, second])
        same_seed = replace(second, case=replace(second.case, seed=first.case.seed))
        for roster in (
            [],
            [first],
            [second, first],
            [first, first],
            [first, second, second],
            [first, same_seed],
        ):
            with self.assertRaises(ValueError):
                suite.check_roster(roster)

    def test_different_cases_cannot_be_compared(self):
        first, second = self.episodes
        with self.assertRaises(ValueError):
            compare([first], [second])


class MetricsTests(unittest.TestCase):
    def test_archived_flights_regenerate_every_statistic(self):
        for split in ("development", "validation", "cadence"):
            folder = Path("evidence") / split
            with self.subTest(folder=folder):
                families = compare(
                    read_episodes(folder / "candidate.jsonl.gz"),
                    read_episodes(folder / "incumbent.jsonl.gz"),
                )
                actual = {family: asdict(pair) for family, pair in families.items()}
                summary = json.loads((folder / "summary.json").read_text())
                self.assertEqual(actual, summary["families"])

    def test_only_completion_times_exclude_timeouts_and_invalid_runs(self):
        first = read_episodes(DEVELOPMENT / "candidate.jsonl.gz")[0].outcome
        early = replace(first, settled=240, longest_hold=240, drift_px=1)
        late = replace(early, settled=1200, drift_px=3)
        timeout = replace(early, success=False, settled=None, longest_hold=239, drift_px=5)
        invalid = replace(timeout, invalid=True, drift_px=7)
        summary = summarize([early, timeout, invalid, late])
        self.assertEqual((summary.wins, summary.n), (2, 4))
        self.assertEqual((summary.timeouts, summary.invalid), (1, 1))
        self.assertEqual(summary.timeout_rate, 0.25)
        self.assertEqual(summary.means.drift_px, 4)
        self.assertEqual((summary.median, summary.p95), (3, 5))
        without_holds = summarize([timeout, invalid])
        self.assertIsNone(without_holds.median)
        self.assertIsNone(without_holds.p95)


class RunnerTests(unittest.TestCase):
    def test_the_simulator_gets_the_bytes_that_were_hashed(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "pilot.bin"
            path.write_bytes(b"frozen")
            controller = Controller.read(str(path))
            path.write_bytes(b"replaced")

            def check_weights(command, **_):
                self.assertEqual(Path(command[1]).read_bytes(), b"frozen")

            with patch("evaluation.runner.subprocess.run", side_effect=check_weights):
                controller.fly(Suite("dev"), BytesIO())
        self.assertEqual(controller.digest, hashlib.sha256(b"frozen").hexdigest())

    def test_a_failure_keeps_the_original_bytes(self):
        source = DEVELOPMENT / "throw-052.json.gz"
        line = gzip.decompress(source.read_bytes())
        flight = json.loads(line)
        for keys in (("case", "hz", "outcome"), ("case", "hz", "release", "outcome")):
            with self.subTest(keys=keys), TemporaryDirectory() as directory:
                log = StringIO()
                episode = save_episode(line, Path(directory), log, keys)
                self.assertEqual(episode, Episode.from_record(flight))
                logged = {key: flight[key] for key in keys}
                self.assertEqual(json.loads(log.getvalue()), logged)
                tape = Path(directory, source.name).read_bytes()
                self.assertEqual(tape, gzip.compress(line, 3, mtime=0))


class ReportTests(unittest.TestCase):
    def test_archived_reports_match_their_summaries(self):
        for name in ("", "development", "validation", "cadence", "reference"):
            folder = Path("evidence") / name
            with self.subTest(folder=folder):
                summary = json.loads((folder / "summary.json").read_text())
                report = markdown_report(
                    summary["split"], summary["revision"], read_comparison(summary)
                )
                self.assertEqual(report, (folder / "report.md").read_text())

    def test_the_reference_subset_only_counts_paired_holds(self):
        summary = json.loads(Path("evidence/reference/summary.json").read_text())
        comparison = read_comparison(summary)
        report = markdown_report("reference", "a", comparison, comparison)
        self.assertIn("- mixed 126/127\n", report)
