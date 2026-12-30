"""Check the v1 evaluator against archived flights without generating new trials."""

import gzip
import hashlib
import json
import unittest
from dataclasses import replace
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from evaluation.metrics import Episode, Outcome, compare, summarize
from evaluation.report import report
from evaluation.runner import Controller, Suite, save_episode, validate_seal


def read_episodes(path):
    with gzip.open(path) as stream:
        return [Episode.from_record(json.loads(line)) for line in stream]


class ReportingTests(unittest.TestCase):
    def test_unfrozen_comparisons_and_missing_seeds_are_rejected(self):
        frozen = {"revision": "a", "candidate_sha256": "b", "incumbent_sha256": "c"}
        for field in frozen:
            with self.assertRaisesRegex(ValueError, "revision and model"):
                validate_seal({**frozen, field: "changed"}, "a", "b", "c")
        for invalid in [None, 0, -1, True, 1.5, 2**64]:
            with self.assertRaisesRegex(ValueError, "seed"):
                validate_seal({**frozen, "seed": invalid}, "a", "b", "c")

    @patch("evaluation.runner.subprocess.check_output", return_value=b'[["throw",2]]')
    def test_an_incomplete_or_reordered_roster_fails_even_for_matching_runs(self, _):
        suite = Suite("dev")
        a, b = read_episodes("evidence/development/candidate.jsonl.gz")[:2]
        suite.check_roster([a, b])
        same_seed = replace(b, case=replace(b.case, seed=a.case.seed))
        for invalid in [[], [a], [b, a], [a, a], [a, b, b], [a, same_seed]]:
            with self.assertRaises(ValueError):
                suite.check_roster(invalid)
        with self.assertRaises(ValueError):
            compare([a], [b])

    def test_invalid_metrics_cannot_be_reported_as_holds(self):
        with gzip.open("evidence/development/candidate.jsonl.gz") as stream:
            row = json.loads(stream.readline())["outcome"]
        for invalid in (
            {"invalid": True},
            {"invalid": 0},
            {"success": 1},
            {"settled": 239},
            {"settled": 1201},
            {"longest_hold": 239},
            {"blocked_steps": -1},
            {"longest_hold": 1201},
            {"blocked_steps": False},
            {"drift_px": float("nan")},
            {"error_px": True},
        ):
            with self.assertRaises(ValueError):
                Outcome(**(row | invalid))

    def test_model_identity_is_bound_to_the_bytes_that_run(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "pilot.bin"
            path.write_bytes(b"frozen")
            model = Controller.read(str(path))
            path.write_bytes(b"replaced")
            with patch("evaluation.runner.subprocess.run") as run:

                def read_model(command, **kwargs):
                    self.assertEqual(Path(command[1]).read_bytes(), b"frozen")

                run.side_effect = read_model
                model.run(Suite("dev"), None)
            self.assertEqual(model.digest, hashlib.sha256(b"frozen").hexdigest())

    def test_stored_raw_rows_regenerate_every_paired_metric(self):
        for split in ["development", "validation", "cadence"]:
            root = f"evidence/{split}"
            paired = compare(
                read_episodes(f"{root}/candidate.jsonl.gz"),
                read_episodes(f"{root}/incumbent.jsonl.gz"),
            )
            with open(f"{root}/summary.json") as stream:
                self.assertEqual(paired, json.load(stream)["families"])

    def test_only_completion_times_exclude_timeouts_and_invalids(self):
        first = read_episodes("evidence/development/candidate.jsonl.gz")[0].outcome
        early = replace(first, settled=240, longest_hold=240, drift_px=1)
        late = replace(early, settled=1200, drift_px=3)
        timeout = replace(
            early, success=False, settled=None, longest_hold=239, drift_px=5
        )
        invalid = replace(timeout, invalid=True, drift_px=7)
        stats = summarize([early, timeout, invalid, late])
        self.assertEqual((stats["wins"], stats["n"]), (2, 4))
        self.assertEqual((stats["timeouts"], stats["invalid"]), (1, 1))
        self.assertEqual(stats["timeout_rate"], 0.25)
        self.assertEqual(stats["means"]["drift_px"], 4)
        self.assertEqual((stats["median"], stats["p95"]), (3, 5))
        empty = summarize([timeout, invalid])
        self.assertIsNone(empty["median"])
        self.assertIsNone(empty["p95"])

    def test_failure_replay_retains_the_original_native_bytes(self):
        source = Path("evidence/development/throw-052.json.gz")
        raw = gzip.decompress(source.read_bytes())
        flight = json.loads(raw)
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            for fields in [
                ("case", "hz", "outcome"),
                ("case", "hz", "release", "outcome"),
            ]:
                stream = StringIO()
                episode = save_episode(raw, folder, stream, fields)
                self.assertEqual(episode, Episode.from_record(flight))
                self.assertEqual(
                    json.loads(stream.getvalue()), {key: flight[key] for key in fields}
                )
                saved = (folder / source.name).read_bytes()
                self.assertEqual(saved, gzip.compress(raw, 3, mtime=0))

    def test_frozen_markdown_matches_the_json_summaries(self):
        for name in ["", "development", "validation", "cadence", "reference"]:
            folder = Path("evidence") / name
            with self.subTest(folder=folder):
                data = json.loads((folder / "summary.json").read_text())
                self.assertEqual(report(data), (folder / "report.md").read_text())

    def test_reference_subset_only_counts_paired_holds(self):
        archived = json.loads(Path("evidence/reference/summary.json").read_text())
        text = report({**archived, "against_reference": archived["families"]})
        self.assertIn("- mixed 126/127\n", text)
