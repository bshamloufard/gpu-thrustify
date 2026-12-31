"""Everything works with a finger on a phone."""

from playwright.sync_api import FloatRect, Page, ViewportSize, expect
from site_page import INK, VERDICT, center
from site_test import FlightTest


class Finger:
    """Touches the page like page.mouse clicks it. Playwright itself can only tap."""

    def __init__(self, page: Page):
        self.session = page.context.new_cdp_session(page)

    def down(self, x: float, y: float):
        self.send("touchStart", {"x": x, "y": y})

    def move(self, x: float, y: float):
        self.send("touchMove", {"x": x, "y": y})

    def up(self):
        self.send("touchEnd")

    def cancel(self):
        self.send("touchCancel")

    def send(self, kind: str, *points: dict):
        touch = {"type": kind, "touchPoints": points}
        self.session.send("Input.dispatchTouchEvent", touch)


class TouchTest(FlightTest):
    page_options = {
        "viewport": ViewportSize(width=390, height=844),
        "has_touch": True,
        "is_mobile": True,
    }

    def setUp(self):
        super().setUp()
        self.finger = Finger(self.page)

    def tap_power(self):
        self.page.touchscreen.tap(*center(self.site.power))

    def test_a_tap_turns_the_pilot_off_and_on(self):
        self.tap_power()
        expect(self.site.power).to_have_text("Turn on AI")
        self.site.wait_until("buttonIsBelow", 770)
        self.tap_power()
        expect(self.site.power).to_have_text("Turn off AI")
        self.site.wait_until("buttonRests")

    def test_nothing_covers_the_button_on_the_floor(self):
        self.tap_power()
        self.site.wait_until("buttonLiesOnFloor")
        self.page.wait_for_timeout(250)
        self.tap_power()
        expect(self.site.power).to_have_text("Turn off AI")
        self.site.wait_until("buttonRests")

    def test_a_cancelled_touch_does_not_press_the_button(self):
        self.finger.down(195, 422)
        self.finger.move(198, 425)
        self.finger.cancel()
        self.page.wait_for_timeout(250)
        expect(self.site.power).to_have_text("Turn off AI")

    def test_a_swipe_throws_the_button_and_does_not_press_it(self):
        self.finger.down(195, 422)
        for distance_px in range(20, 151, 25):
            self.finger.move(195, 422 - distance_px)
        self.finger.up()
        self.assertLess(center(self.site.power)[1], 412)
        self.site.wait_until("buttonRests")
        expect(self.site.power).to_have_text("Turn off AI")

    def test_a_pull_reaches_a_quarter_of_the_page_width(self):
        self.finger.down(195, 640)
        self.finger.move(195, 795)
        self.site.wait_for_guide(195, 640)
        self.site.wait_for_guide(195, 738)
        self.site.wait_for_no_guide(195, 760)
        with self.site.expect_shot():
            self.finger.up()
        self.site.wait_until("buttonRests")

    def test_a_cancelled_pull_shoots_nothing(self):
        self.finger.down(195, 640)
        self.finger.move(195, 720)
        self.site.wait_for_guide(195, 640)
        with self.site.expect_no_shot():
            self.finger.cancel()
        self.site.wait_for_no_guide(195, 640)

    def test_the_panel_is_a_sheet_and_the_button_stays_in_reach(self):
        self.site.toggle.tap()
        self.site.reset.tap()
        self.site.wait_until("buttonRests")
        site = self.site
        for part in (site.closeup, site.history, site.toolbar, site.toggle):
            expect(part).to_be_in_viewport(ratio=1)
        self.tap_power()
        expect(self.site.power).to_have_text("Turn on AI")

    def test_a_tap_in_the_closeup_adds_weight(self):
        self.site.toggle.tap()
        self.site.load.tap()
        self.site.wait_for_weight("10%")
        expect(self.site.caption).to_have_text("10% weight")
        self.site.wait_until("buttonRests")

    def test_a_swipe_throws_both_racers(self):
        self.site.toggle.tap()
        self.site.race.tap()
        self.site.wait_until("hullsAreAt", 300, 53)
        expect(self.site.again).to_be_in_viewport(ratio=1)
        self.finger.down(195, 633)
        self.finger.move(230, 603)
        self.site.wait_until("hullsAreAt", 230, 181)
        self.finger.up()
        expect(self.site.caption).to_have_text("")
        expect(self.site.caption).to_have_text(VERDICT)

    def test_the_review_fits_the_page(self):
        self.site.toggle.tap()
        self.site.sweep.tap()
        self.assertEqual(len(self.site.wait_for_outcomes()), 256)
        expect(self.site.outcomes).to_be_in_viewport(ratio=1)
        self.site.outcome(255).tap()
        expect(self.site.caption).to_have_text("Impossible")

    def test_the_toggle_goes_back_page_by_page(self):
        self.site.toggle.tap()
        self.site.sweep.tap()
        expect(self.site.panel).to_have_attribute("data-page", "review")
        for page in ("fly", "closed"):
            self.site.toggle.tap()
            expect(self.site.panel).to_have_attribute("data-page", page)

    def test_the_button_finds_the_middle_when_the_phone_is_turned(self):
        self.page.set_viewport_size(ViewportSize(width=844, height=390))
        self.site.wait_until("buttonRests")

    def test_the_corner_follows_a_late_safe_area(self):
        safe_px = 34
        panel = self.page.locator("#panel")
        panel.evaluate("(node, px) => node.style.setProperty('--safe-bottom', px + 'px')", safe_px)
        self.site.wait_while("isStretched", "#panel-canvas")
        self.site.wait_until("showsColor", "#panel-canvas", INK, self.corner_edge(safe_px), 40)

    def corner_edge(self, safe_px):
        toggle = self.page.locator("#panel-toggle").bounding_box()
        self.assertAlmostEqual(toggle["y"] + toggle["height"], 844 - safe_px, delta=1)
        return FloatRect(x=toggle["x"] + 4, y=toggle["y"] - 1, width=100, height=3)
