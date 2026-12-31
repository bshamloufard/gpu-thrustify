"""The button can be pressed, carried and thrown, and falls without its pilot."""

from playwright.sync_api import expect
from recording import Kind
from site_page import center
from site_test import FlightTest


class ButtonTest(FlightTest):
    def recorded_kinds(self):
        return [event.kind for event in self.site.recorded_events()]

    def test_without_a_pilot_it_lies_on_its_foot_and_corner(self):
        hull = self.site.power.bounding_box()
        foot = self.site.foot.bounding_box()
        self.assertLessEqual(foot["y"] + foot["height"], hull["y"] + hull["height"])
        self.site.power.click()
        expect(self.site.power).to_have_text("Turn on AI")
        self.site.wait_until("buttonLiesOnFloor")
        self.site.power.click()
        self.site.wait_until("buttonRests")

    def test_a_press_counts_although_the_button_falls_away_from_it(self):
        just_below = (640, 390)
        self.page.mouse.move(*just_below)
        self.site.power.press("Enter")
        self.site.wait_until("isOnTop", "#power", *just_below)
        self.page.mouse.down()
        self.site.wait_while("isOnTop", "#power", *just_below)
        self.page.mouse.up()
        expect(self.site.power).to_have_text("Turn off AI")
        self.site.wait_until("buttonRests")

    def test_a_drag_throws_it_and_does_not_press_it(self):
        x, y = center(self.site.power)
        self.site.drag((x + 43, y + 10), (x + 215, y - 130), steps=9)
        self.page.mouse.up()
        expect(self.site.power).to_have_text("Turn off AI")
        self.assertGreater(center(self.site.power)[0], x + 8)
        self.site.power.press("ArrowLeft")
        kinds = set(self.recorded_kinds())
        self.assertLessEqual({Kind.GRAB, Kind.THROW}, kinds)
        self.assertTrue(kinds & {Kind.RELEASE, Kind.FLING})
        self.assertNotIn(Kind.TOGGLE_POWER, kinds)

    def test_escape_lets_go_of_it_without_a_throw(self):
        self.site.drag((640, 360), (760, 360), steps=3)
        self.page.keyboard.press("Escape")
        self.site.wait_until("buttonRests")
        self.page.mouse.up()
        kinds = self.recorded_kinds()
        self.assertEqual(kinds[-1], Kind.RELEASE)
        self.assertNotIn(Kind.FLING, kinds)

    def test_r_starts_a_new_flight(self):
        self.site.power.click()
        self.site.wait_until("buttonIsBelow", 350)
        self.page.keyboard.press("r")
        expect(self.site.power).to_have_text("Turn off AI")
        self.site.wait_until("buttonRests")
        self.assertEqual(self.recorded_kinds(), [])

    def test_tab_reaches_only_the_toggle_beside_it(self):
        self.site.power.focus()
        self.page.keyboard.press("Tab")
        expect(self.site.toggle).to_be_focused()
        self.page.keyboard.press("Tab")
        self.assertTrue(self.page.evaluate("document.activeElement === document.body"))
