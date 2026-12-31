"""Two pilots get the same throw, each in its own half of the page."""

import re

from playwright.sync_api import expect
from site_page import VERDICT, YOU
from site_test import FlightTest

FIRST_START = (942, 50)
FIRST_VERDICT = re.compile(r"^(20|1\.3) KB wins by \d\.\d\d s$")


class RaceTest(FlightTest):
    def test_a_replay_at_half_speed_ends_like_the_race(self):
        with self.site.reduced_motion():
            self.site.open_race()
            expect(self.site.hulls).to_have_text(["20 KB", "1.3 KB"])
            expect(self.site.caption).to_have_text(FIRST_VERDICT)
        verdict = self.site.caption.text_content()
        self.site.slow.click()
        expect(self.site.caption).to_have_text("Replay at half speed")
        expect(self.site.caption).to_have_text(verdict, timeout=11000)

    def test_the_same_throw_in_either_half_is_the_same_race(self):
        self.page.emulate_media(reduced_motion="reduce")
        self.site.open_race()
        expect(self.site.caption).to_have_text(FIRST_VERDICT)
        first_verdict = self.site.caption.text_content()
        verdicts = []
        for target_y in (180, 540):
            self.site.drag((640, target_y), (795, target_y - 70))
            self.site.wait_until("hullsAreAt", 795, 110)
            expect(self.site.caption).to_have_text("")
            self.page.mouse.up()
            expect(self.site.caption).to_have_text(VERDICT)
            verdicts.append(self.site.caption.text_content())
        self.assertEqual(verdicts[0], verdicts[1])
        self.assertNotEqual(verdicts[0], first_verdict)

    def test_it_throws_again_from_anywhere(self):
        self.page.emulate_media(reduced_motion="reduce")
        self.site.open_race()
        self.site.again.click()
        expect(self.site.caption).to_have_text(VERDICT)

    def test_a_press_on_the_target_becomes_a_throw(self):
        self.site.open_race()
        self.site.wait_until("hullsAreAt", *FIRST_START)
        self.page.mouse.move(640, 180)
        self.page.mouse.down()
        self.site.wait_until("hullsAreAt", 640, 180)
        self.page.mouse.move(795, 110)
        self.site.wait_until("showsColor", "#page-tiles", YOU)
        self.page.mouse.up()
        self.site.wait_while("hullsAreAt", 795, 110)

    def test_leaving_it_calls_the_throw_off(self):
        self.page.emulate_media(reduced_motion="reduce")
        self.site.open_race()
        expect(self.site.caption).to_have_text(FIRST_VERDICT)
        self.site.drag((640, 180), (795, 110))
        self.page.keyboard.press("Escape")
        self.page.mouse.move(795, 150)
        self.site.race.press("Enter")
        expect(self.site.caption).to_have_text(FIRST_VERDICT)

    def test_leaving_it_brings_the_button_back(self):
        self.site.open_race()
        self.site.wait_until("hullsAreAt", *FIRST_START)
        self.site.slow.click()
        self.page.keyboard.press("Escape")
        self.page.keyboard.press("Escape")
        expect(self.site.panel_content).to_be_hidden()
        expect(self.site.hulls).to_have_text(["Turn off AI"])
        self.site.wait_until("buttonRests")
