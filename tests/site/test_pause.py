"""Space stops time everywhere, whatever was clicked before."""

from playwright.sync_api import expect
from site_page import VERDICT, YOU
from site_test import FlightTest


class PauseTest(FlightTest):
    def pause_in_free_fall(self):
        self.site.power.click()
        expect(self.site.power).to_have_text("Turn on AI")
        self.site.wait_until("buttonIsBelow", 350)
        self.page.keyboard.press("Space")
        expect(self.site.resume).to_be_visible()

    def assert_nothing_moves(self):
        places = [hull.bounding_box() for hull in self.site.hulls.all()]
        self.page.wait_for_timeout(150)
        later_places = [hull.bounding_box() for hull in self.site.hulls.all()]
        self.assertEqual(later_places, places)

    def test_the_falling_button_hangs_in_the_air(self):
        expect(self.site.resume).to_be_hidden()
        self.pause_in_free_fall()
        self.assertLess(self.site.power.bounding_box()["y"], 660)
        self.assert_nothing_moves()

    def test_the_key_does_not_press_the_focused_button(self):
        self.pause_in_free_fall()
        expect(self.site.power).to_be_focused()
        self.page.wait_for_timeout(150)
        expect(self.site.power).to_have_text("Turn on AI")

    def test_a_shot_waits_until_time_goes_on(self):
        self.pause_in_free_fall()
        self.page.keyboard.press("Enter")
        expect(self.site.power).to_have_text("Turn off AI")
        self.site.drag((280, 360), (200, 360))
        self.site.wait_until("showsColor", "#page-tiles", YOU)
        self.page.mouse.up()
        expect(self.site.flying_ball).to_have_count(1)
        self.page.wait_for_timeout(150)
        self.site.wait_for_guide(280, 360)
        self.site.resume.click()
        expect(self.site.resume).to_be_hidden()
        expect(self.site.flying_ball).to_have_count(0)
        self.site.wait_until("buttonRests")

    def test_a_pause_lasts_while_the_panel_opens(self):
        self.page.keyboard.press("Space")
        self.site.open_panel()
        expect(self.site.resume).to_be_hidden()
        expect(self.site.pause).to_have_attribute("aria-label", "Play")
        self.page.keyboard.press("Space")
        expect(self.site.pause).to_have_attribute("aria-label", "Pause")

    def test_it_works_after_a_click_on_a_control(self):
        self.site.open_panel()
        self.site.surprise.click()
        self.page.keyboard.press("Space")
        expect(self.site.pause).to_have_attribute("aria-label", "Play")
        expect(self.site.surprise).to_have_css("outline-style", "none")

    def test_a_control_that_the_keyboard_has_reached_keeps_the_key(self):
        self.site.open_panel()
        self.site.jets.last.press("Tab")
        expect(self.site.gravity).to_be_focused()
        self.page.keyboard.press("Space")
        expect(self.site.gravity).to_be_checked()
        expect(self.site.pause).to_have_attribute("aria-label", "Pause")

    def test_both_racers_wait(self):
        self.site.open_race()
        expect(self.site.hulls.last).to_be_visible()
        self.page.wait_for_timeout(1000)
        self.page.keyboard.press("Space")
        expect(self.site.resume).to_be_visible()
        self.assert_nothing_moves()
        self.page.keyboard.press("Space")
        expect(self.site.resume).to_be_hidden()
        expect(self.site.caption).to_have_text(VERDICT)
