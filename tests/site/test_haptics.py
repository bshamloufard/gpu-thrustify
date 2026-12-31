"""A phone lets the hand feel what happens to the button."""

from playwright.sync_api import expect
from site_test import FlightTest
from test_touch import Finger, TouchTest

RECORD_VIBRATIONS = """
window.vibrations = [];
navigator.vibrate = (pattern) => vibrations.push([pattern].flat().length);
"""
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"
TICK, HARD_HIT = 1, 3


class VibrationTest(FlightTest):
    page_options = TouchTest.page_options

    def setUp(self):
        super().setUp()
        self.finger = Finger(self.page)
        self.page.evaluate(RECORD_VIBRATIONS)

    def take_vibrations(self):
        return self.page.evaluate("vibrations.splice(0)")

    def pull(self):
        self.finger.down(195, 600)
        for distance_px in range(10, 121, 10):
            self.finger.move(195, 600 + distance_px)
        self.page.wait_for_timeout(100)

    def test_a_pull_has_notches_and_the_hit_is_hard(self):
        self.page.emulate_media(reduced_motion="no-preference")
        self.pull()
        ticks = self.take_vibrations()
        self.assertEqual(set(ticks), {TICK})
        self.assertIn(len(ticks), range(4, 7))
        self.finger.up()
        self.page.wait_for_function(f"vibrations.includes({HARD_HIT})")

    def test_the_button_is_felt_when_it_lands(self):
        self.page.emulate_media(reduced_motion="no-preference")
        self.page.touchscreen.tap(195, 422)
        self.page.wait_for_function("vibrations.length > 1")
        self.assertEqual(self.take_vibrations()[0], TICK)


class SwitchTest(TouchTest):
    """An iPhone has an invisible switch above the stage. Every touch must still get through."""

    page_options = {**TouchTest.page_options, "user_agent": IPHONE}

    def test_the_switch_covers_the_stage_but_not_the_panel(self):
        self.assertTrue(self.page.evaluate("probes.isOnTop('#haptic-pad', 195, 422)"))
        self.page.locator("#panel-toggle").tap()
        expect(self.page.locator("#panel")).to_have_attribute("data-page", "fly")

    def test_the_switch_is_gone_in_the_race(self):
        self.page.locator("#panel-toggle").tap()
        self.page.locator("#race").tap()
        expect(self.page.locator("#haptic-pad")).to_be_hidden()


del TouchTest
