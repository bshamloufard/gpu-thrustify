"""The page can be used before its pilot has arrived."""

from playwright.sync_api import FloatRect, expect
from site_page import center
from site_test import SiteTest


class StartupTest(SiteTest):
    def setUp(self):
        super().setUp()
        self.held_requests = []
        self.page.route("**/pilot.bin", lambda route: self.held_requests.append(route))
        self.page.goto(self.url)

    def let_pilot_arrive(self):
        [request] = self.held_requests
        request.continue_()
        self.site.wait_until_loaded()

    def test_the_button_starts_like_an_unstyled_div_and_flies_to_the_middle(self):
        power = self.site.power
        corner = FloatRect(x=8, y=56, width=144, height=48)
        self.assertEqual(power.bounding_box(), corner)
        expect(power).to_have_text("Turn off AI")
        expect(power).to_have_css("background-color", "rgb(12, 12, 12)")
        expect(power).to_have_css("border-radius", "0px")
        expect(self.site.toggle).to_have_text("Break it")
        expect(self.page.locator("button:visible")).to_have_count(2)
        self.let_pilot_arrive()
        self.site.wait_until("buttonRests")

    def test_an_early_click_turns_the_pilot_off(self):
        self.site.power.click()
        self.let_pilot_arrive()
        expect(self.site.power).to_have_text("Turn on AI")
        expect(self.site.panel_content).to_be_hidden()
        self.site.wait_until("buttonIsBelow", 355)

    def test_the_panel_opens_late_and_does_not_disturb_an_early_press(self):
        for _ in range(3):
            self.site.toggle.click()
        expect(self.site.panel_content).to_be_hidden()
        self.page.mouse.move(*center(self.site.power))
        self.page.mouse.down()
        self.let_pilot_arrive()
        expect(self.site.panel_content).to_be_visible()
        self.page.mouse.up()
        expect(self.site.power).to_have_text("Turn on AI")


class PlainHttpTest(SiteTest):
    def test_it_starts_where_the_browser_cannot_hash(self):
        """That is how a phone sees the page when a computer nearby serves it."""
        self.page.add_init_script("delete Crypto.prototype.subtle")
        self.site.open(self.url)
        self.assertFalse(self.page.evaluate("'subtle' in crypto"))
        self.site.wait_until("buttonRests")
