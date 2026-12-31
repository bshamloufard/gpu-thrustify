"""One file holds the whole page and opens from disk without a network."""

import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect
from site_page import VERDICT
from site_test import SiteTest


class StandaloneTest(SiteTest):
    def setUp(self):
        super().setUp()
        empty_folder = self.enterContext(TemporaryDirectory())
        file = Path(shutil.copy("dist/Thrustify.html", empty_folder))
        self.page.context.set_offline(True)
        self.site.open(file.resolve().as_uri())

    def test_the_button_flies(self):
        self.site.wait_until("buttonRests")
        self.site.drag((280, 360), (164, 360))
        self.site.wait_for_guide(280, 360)
        self.page.mouse.up()
        self.site.wait_until("buttonIsRightOf", 570)
        self.site.wait_until("buttonRests")
        self.site.power.click()
        expect(self.site.power).to_have_text("Turn on AI")
        self.page.keyboard.press("Enter")
        expect(self.site.power).to_have_text("Turn off AI")

    def test_the_pilots_race(self):
        self.page.emulate_media(reduced_motion="reduce")
        self.site.open_race()
        expect(self.site.caption).to_have_text(VERDICT)

    def test_the_flight_is_reviewed(self):
        self.site.open_review()
        self.assertEqual(len(self.site.wait_for_outcomes()), 256)
        expect(self.site.outcomes).to_be_in_viewport(ratio=1)
        self.site.outcome(255).click()
        expect(self.site.caption).to_have_text("Impossible")
