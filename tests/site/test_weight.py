"""Weight is put on the button in the close-up, which shows it 1.75 times as large."""

from playwright.sync_api import expect
from site_page import center
from site_test import FlightTest

SCALE = 1.75


class WeightTest(FlightTest):
    def setUp(self):
        super().setUp()
        with self.site.reduced_motion():
            self.site.open_panel()
        self.site.wait_until("buttonRests")
        self.middle = center(self.site.load)

    def place(self, right_px=0, down_px=0):
        x, y = self.middle
        return x + SCALE * right_px, y + SCALE * down_px

    def add_all_weight(self):
        self.site.load.press("Enter")
        for _ in range(6):
            self.page.keyboard.press("ArrowUp")
        self.site.wait_for_weight("40%")
        self.site.wait_until("buttonRests")

    def test_a_press_adds_it_where_it_lands(self):
        self.site.wait_for_weight("None")
        self.page.mouse.move(*self.place(right_px=36))
        expect(self.site.caption).to_have_text("Hold to add weight")
        jolt = self.site.watch("buttonIsJolted")
        self.page.mouse.down()
        expect(self.site.caption).to_have_text("10% weight")
        self.page.mouse.up()
        jolt.wait()
        self.site.wait_for_weight("10%, 36 px right")
        self.site.wait_until("buttonRests")
        expect(self.site.caption).to_have_text("Remove weight")

    def test_holding_on_somewhere_else_moves_it_there_and_adds_more(self):
        self.site.load.press("Enter")
        self.site.wait_until("buttonRests")
        self.page.mouse.move(*self.place(right_px=-36))
        expect(self.site.caption).to_have_text("Move weight here")
        self.page.mouse.down()
        self.site.wait_for_weight("10%, 36 px left")
        expect(self.site.load).to_have_attribute("aria-valuenow", "40")
        self.page.wait_for_timeout(200)
        expect(self.site.caption).to_have_text("40% weight")
        self.page.mouse.up()
        self.site.wait_for_weight("40%, 36 px left")
        self.site.wait_until("buttonRests")

    def test_it_is_dragged_along_the_hull(self):
        self.add_all_weight()
        self.site.drag(self.place(), self.place(right_px=-36), steps=6)
        self.site.wait_for_weight("40%, 36 px left")
        self.page.mouse.up()
        self.site.wait_for_weight("40%, 36 px left")
        self.site.wait_until("buttonRests")

    def test_it_is_dragged_off_the_hull(self):
        self.add_all_weight()
        self.site.drag(self.place(), self.place(down_px=63), steps=6)
        expect(self.site.caption).to_have_text("Remove weight")
        self.site.wait_for_weight("40%, 24 px down")
        self.page.mouse.up()
        self.site.wait_for_weight("None")
        expect(self.site.caption).to_have_text("")
        self.site.wait_until("buttonRests")

    def test_a_tap_adds_it_and_a_second_tap_takes_it_off(self):
        for weight in ("10%", "None"):
            self.page.mouse.click(*self.place())
            self.site.wait_for_weight(weight)
            self.site.wait_until("buttonRests")

    def test_weight_set_by_key_stays_until_the_reset(self):
        self.site.load.press("Enter")
        for key in ("ArrowUp", "ArrowRight", "ArrowRight"):
            self.page.keyboard.press(key)
        self.site.wait_for_weight("15%, 16 px right")
        self.site.toggle.click()
        expect(self.site.panel_content).to_be_hidden()
        self.site.open_panel()
        self.site.wait_for_weight("15%, 16 px right")
        self.site.reset.click()
        self.site.wait_for_weight("None")
        self.site.wait_until("buttonRests")
