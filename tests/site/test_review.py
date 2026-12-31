"""A saved flight is flown again with every combination of broken jets."""

from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile

from playwright.sync_api import FilePayload, ViewportSize, expect
from recording import Kind
from site_test import FlightTest

RECOVERED = "1"


class ReviewTest(FlightTest):
    page_options = {"viewport": ViewportSize(width=1060, height=620)}

    def setUp(self):
        super().setUp()
        self.site.drag((573, 320), (745, 170), steps=9)
        self.page.mouse.up()
        self.site.power.press("ArrowLeft")
        self.site.open_review()
        # Away from the controls, whose names would replace the result in the caption.
        self.page.mouse.move(100, 100)

    def test_it_tries_every_combination_of_jets(self):
        outcomes = self.site.wait_for_outcomes()
        combinations = sorted(outcome.broken_jets for outcome in outcomes)
        self.assertEqual(combinations, list(range(256)))
        recovered = sum(outcome.verdict == RECOVERED for outcome in outcomes)
        expect(self.site.caption).to_have_text(f"{recovered} of 256 recovered")
        expect(self.site.outcomes).to_be_in_viewport(ratio=1)

    def test_neighbors_differ_by_one_jet(self):
        jets = [outcome.broken_jets for outcome in self.site.wait_for_outcomes()]
        for i in range(256):
            if i % 16:
                self.assertEqual((jets[i] ^ jets[i - 1]).bit_count(), 1)
            if i >= 16:
                self.assertEqual((jets[i] ^ jets[i - 16]).bit_count(), 1)

    def test_an_outcome_can_be_chosen_and_replayed(self):
        self.site.wait_for_outcomes()
        without_jets = self.site.outcome(255)
        expect(without_jets).to_have_attribute(
            "aria-label", "Jets 1, 2, 3, 4, 5, 6, 7, 8 cut. Impossible."
        )
        without_jets.click()
        expect(self.site.caption).to_have_text("Impossible")
        expect(without_jets).to_have_attribute("aria-current", "true")
        expect(self.site.cut_jets).to_have_count(8)
        self.site.timeline.press("End")
        expect(self.site.power).to_have_text("Impossible")
        self.site.timeline.press("Home")
        expect(self.site.timeline).to_have_value("0")
        expect(self.site.power).to_have_text("Turn off AI")
        expect(self.site.pause).to_have_attribute("aria-label", "Play")
        for label in ("Pause", "Play"):
            self.page.keyboard.press("Space")
            expect(self.site.pause).to_have_attribute("aria-label", label)

    def test_a_link_holds_the_same_flight_on_a_page_of_another_size(self):
        outcomes = self.site.wait_for_outcomes()
        flight = quote(self.site.save_flight().text, safe="")
        self.page.set_viewport_size(ViewportSize(width=839, height=639))
        self.page.goto(f"{self.url}#{flight}")
        self.page.reload()
        self.assertEqual(self.site.wait_for_outcomes(), outcomes)
        expect(self.site.outcomes).to_be_in_viewport(ratio=1)

    def test_a_flight_is_saved_as_it_was_before_the_panel_opened(self):
        flight = self.site.save_flight()
        self.assertRegex(flight.model, "^[0-9a-f]{16}$")
        self.assertEqual((flight.width, flight.height), (1060, 620))
        self.assertNotIn(Kind.RESIZE, [event.kind for event in flight.events])

    def test_a_file_of_another_version_is_refused(self):
        file = FilePayload(name="bad.json", mimeType="application/json", buffer=b'{"v":-1}')
        self.site.import_file.set_input_files(file)
        expect(self.site.caption).to_contain_text("Unsupported replay")

    def test_the_source_code_comes_with_the_same_pilot(self):
        with self.page.expect_download() as download:
            self.site.source.click()
        with ZipFile(download.value.path()) as archive:
            names = archive.namelist()
            [pilot] = [name for name in names if name.endswith("models/pilot.bin")]
            self.assertEqual(archive.read(pilot), Path("dist/pilot.bin").read_bytes())
