"""A device that is too slow for the simulated exhaust gets plain flames."""

from playwright.sync_api import ViewportSize, expect
from site_page import HEAT
from site_test import SiteTest

# The page times a few frames when it starts. This clock decides what it finds.
FAKE_CLOCK = """
    let time = 0;
    performance.now = () => (time += {ms_per_reading});
    window.restoreClock = () => delete performance.now;
"""


class ExhaustTest(SiteTest):
    page_options = {"viewport": ViewportSize(width=800, height=500)}

    def open_on_device(self, ms_per_reading):
        self.page.add_init_script(FAKE_CLOCK.format(ms_per_reading=ms_per_reading))
        self.site.open(self.url)
        self.page.evaluate("restoreClock()")
        self.site.wait_until("buttonRests")

    def test_a_fast_device_simulates_the_exhaust(self):
        self.open_on_device(ms_per_reading=0)
        expect(self.site.exhaust).to_be_visible()
        self.site.power.press("ArrowRight")
        self.site.wait_until("showsColor", "#exhaust", HEAT)

    def test_a_slow_device_draws_flames(self):
        self.open_on_device(ms_per_reading=50)
        expect(self.site.exhaust).to_be_hidden()
        self.site.power.press("ArrowRight")
        self.site.wait_until("showsColor", "#effects", HEAT)
