"""The panel shows the flight and makes it harder."""

import re

from playwright.sync_api import expect
from site_page import HEAT, INK, YOU, center
from site_test import FlightTest


class PanelTest(FlightTest):
    def setUp(self):
        super().setUp()
        with self.site.reduced_motion():
            self.site.open_panel()

    def test_the_button_makes_room_for_it(self):
        self.site.toggle.click()
        expect(self.site.panel_content).to_be_hidden()
        self.site.wait_until("buttonRests")
        self.site.toggle.click()
        expect(self.site.panel_content).to_be_visible()
        self.site.wait_until("buttonRests")

    def test_escape_goes_back_page_by_page(self):
        self.site.race.click()
        for page in ("race", "fly", "closed"):
            expect(self.site.panel).to_have_attribute("data-page", page)
            self.page.keyboard.press("Escape")
        expect(self.site.panel_content).to_be_hidden()

    def test_the_focus_moves_to_the_toggle_when_its_control_goes(self):
        self.site.race.press("Enter")
        expect(self.site.toggle).to_be_focused()
        expect(self.site.toggle).to_have_attribute("aria-label", "Back")

    def test_a_press_between_the_instruments_pulls_no_ball(self):
        x = self.site.panel.bounding_box()["x"] + 20
        with self.site.expect_no_shot():
            self.site.drag((x, 40), (x, 140))
            self.page.mouse.up()

    def test_the_first_caption_opens_in_place_and_the_next_one_glides(self):
        self.page.mouse.move(40, 40)
        expect(self.site.caption).to_have_text("")
        self.site.wait_while("captionGlides")
        glide = self.site.watch("captionGlides")
        self.site.sweep.hover()
        expect(self.site.caption).to_have_text("Test all 256 jet failures")
        self.page.wait_for_timeout(50)
        self.assertFalse(glide.was_seen())
        self.site.pause.hover()
        expect(self.site.caption).to_have_text("Pause")
        glide.wait()

    def test_a_throw_shows_on_the_instruments(self):
        self.site.reset.click()
        self.site.power.press("ArrowLeft")
        history = self.site.history.bounding_box()
        for color in (INK, HEAT, YOU):
            self.site.wait_until("showsColor", "#panel-canvas", color, history)
        closeup = self.site.closeup.bounding_box()
        self.site.wait_until("showsColor", "#panel-canvas", HEAT, closeup)
        expect(self.site.distance).to_have_attribute(
            "aria-label", re.compile(r"^[1-9]\d+ px from center$")
        )
        self.site.history.hover()
        expect(self.site.caption).to_have_text(re.compile(r"^\d+ px, \d\.\d s ago$"))

    def test_jets_are_cut_and_repaired_by_key(self):
        expect(self.site.jets).to_have_count(8)
        expect(self.site.cut_jets).to_have_count(0)
        for jet in self.site.jets.all():
            jet.press("Enter")
        expect(self.site.cut_jets).to_have_count(8)
        expect(self.site.caption).to_have_text("Repair jet")
        self.site.jets.first.press("Enter")
        expect(self.site.cut_jets).to_have_count(7)
        expect(self.site.caption).to_have_text("Cut jet")

    def test_a_jet_is_torn_off_by_hand(self):
        self.site.wait_until("buttonRests")
        x, y = center(self.site.jets.nth(2))
        self.page.mouse.move(x, y)
        expect(self.site.caption).to_have_text("Cut jet")
        jolt = self.site.watch("buttonIsJolted")
        self.page.mouse.down()
        self.page.mouse.move(x - 20, y - 20, steps=2)
        jolt.wait()
        self.page.mouse.up()
        expect(self.site.cut_jets).to_have_count(1)
        self.site.wait_until("buttonRests")

    def test_the_toolbar_offers_seven_controls(self):
        controls = self.site.toolbar.locator(".icon-button:visible")
        expect(controls).to_have_count(7)

    def test_gravity_can_be_reversed(self):
        self.site.gravity.click()
        expect(self.site.gravity).to_be_checked()
        expect(self.site.caption).to_have_text("Reverse gravity")

    def test_surprise_cuts_a_jet_and_adds_weight_until_the_reset(self):
        self.site.surprise.click()
        expect(self.site.cut_jets).to_have_count(1)
        expect(self.site.load).to_have_attribute(
            "aria-valuetext", re.compile("^(10|20)%, 72 px (left|right)$")
        )
        self.site.reset.click()
        expect(self.site.cut_jets).to_have_count(0)
        self.site.wait_for_weight("None")
        expect(self.site.panel_content).to_be_visible()

    def test_the_shoot_control_fires_a_ball(self):
        with self.site.expect_shot():
            self.site.shoot.click()

    def test_one_step_is_four_ticks(self):
        self.page.emulate_media(reduced_motion="reduce")
        self.site.pause.click()
        expect(self.site.reset).to_be_hidden()
        tick = self.page.evaluate("probes.drawnTick()")
        self.page.evaluate("resetTrace()")
        self.site.power.press("ArrowLeft")
        self.site.step.click()
        self.page.wait_for_function("tick => probes.drawnTick() === tick", arg=tick + 4)
        self.assertEqual(self.page.evaluate("flightTrace().inputs.length"), 1)
        self.site.pause.click()
        expect(self.site.step).to_be_hidden()
