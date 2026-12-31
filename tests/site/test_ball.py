"""Pull anywhere on the page and let go, and a ball flies at the button."""

from playwright.sync_api import FloatRect, expect
from recording import Kind
from site_page import YOU
from site_test import FlightTest

START = (280, 360)


class BallTest(FlightTest):
    def pull(self, distance_px):
        x, y = START
        self.site.drag(START, (x - distance_px, y))

    def assert_shot_from_start(self, shot, speed):
        self.assertEqual((shot.kind, shot.x, shot.y), (Kind.SHOT, -2.5, 0))
        self.assertAlmostEqual(shot.vx, speed, places=9)
        self.assertEqual(shot.vy, 0)

    def test_a_click_shows_how_to_pull(self):
        with self.site.expect_shot():
            self.page.mouse.click(*START)
            self.site.wait_for_guide(*START)

    def test_the_page_follows_the_hand(self):
        self.site.wait_while("isPainted", "#page-tiles")
        self.pull(72)
        self.site.wait_for_guide(*START)
        beside_hand = FloatRect(x=160, y=300, width=110, height=120)
        self.site.wait_until("showsColor", "#page-tiles", YOU, beside_hand)
        self.page.wait_for_timeout(250)
        other_side = FloatRect(x=296, y=260, width=200, height=200)
        self.site.wait_while("isPainted", "#page-tiles", other_side)

    def test_the_path_ends_where_the_ball_will_touch_the_button(self):
        self.pull(72)
        self.site.wait_for_guide(550, 360)

    def test_a_pull_reaches_no_further_than_120_px(self):
        for distance_px in (120, 240):
            self.pull(distance_px)
            self.site.wait_for_guide(160, 360)
            self.site.wait_for_no_guide(140, 360)
            self.page.keyboard.press("Escape")
            self.page.mouse.up()

    def test_a_longer_pull_shoots_harder(self):
        for distance_px, pushed_to in ((30, 580), (90, 580), (120, 1000), (240, 1000)):
            self.pull(distance_px)
            with self.site.expect_shot():
                self.page.mouse.up()
            self.site.wait_until("buttonIsRightOf", pushed_to)
            self.site.wait_until("buttonRests")
        shots = self.site.recorded_events()
        for shot, speed in zip(shots, (3, 9, 12, 12), strict=True):
            self.assert_shot_from_start(shot, speed)

    def test_a_hit_bursts_out_of_the_page_only_where_it_strikes(self):
        self.pull(120)
        on_the_way = FloatRect(x=300, y=340, width=240, height=40)
        beside_the_hit = FloatRect(x=540, y=318, width=28, height=28)
        behind_the_button = FloatRect(x=760, y=0, width=240, height=720)
        track = self.site.watch("isPainted", "#page-tiles", on_the_way)
        burst = self.site.watch("isPainted", "#page-tiles", beside_the_hit)
        wrong_side = self.site.watch("isPainted", "#page-tiles", behind_the_button)
        with self.site.expect_shot():
            self.page.mouse.up()
        track.wait()
        burst.wait()
        self.page.wait_for_timeout(400)
        self.assertFalse(wrong_side.was_seen())

    def test_going_back_to_the_start_calls_the_shot_off(self):
        self.pull(72)
        self.site.wait_for_guide(*START)
        with self.site.expect_no_shot():
            self.page.mouse.move(281, 359)
            self.page.mouse.up()
        self.site.wait_for_no_guide(*START)

    def test_escape_calls_the_shot_off(self):
        self.pull(80)
        self.site.wait_for_guide(*START)
        with self.site.expect_no_shot():
            self.page.keyboard.press("Escape")
            self.page.mouse.up()
        self.site.wait_for_no_guide(*START)
        self.site.wait_while("isPainted", "#page-tiles")

    def test_a_press_just_below_the_button_pulls_a_ball(self):
        self.site.drag((640, 392), (640, 470))
        self.site.wait_for_guide(640, 470)
        self.page.keyboard.press("Escape")
        self.page.mouse.up()
        self.site.wait_for_no_guide(640, 470)

    def test_letting_go_over_the_button_shoots_and_does_not_press_it(self):
        self.pull(-360)
        with self.site.expect_shot():
            self.page.mouse.up()
        expect(self.site.power).to_have_text("Turn off AI")
        [shot] = self.site.recorded_events()
        self.assert_shot_from_start(shot, -12)

    def test_the_keyboard_aims_and_shoots(self):
        self.site.power.press("b")
        expect(self.site.caption).to_have_text("Arrows aim. Enter fires.")
        self.page.keyboard.press("ArrowRight")
        with self.site.expect_shot():
            self.page.keyboard.press("Enter")
        [shot] = self.site.recorded_events()
        self.assertEqual(shot.kind, Kind.SHOT)

    def test_a_shot_takes_the_button_out_of_the_hand(self):
        with self.site.expect_shot():
            self.page.mouse.click(*START)
            self.site.drag((640, 360), (760, 360), steps=3)
        self.page.mouse.up()
        kinds = [event.kind for event in self.site.recorded_events()]
        self.assertEqual(kinds[-2:], [Kind.RELEASE, Kind.SHOT])

    def test_the_keyboard_does_not_aim_while_the_button_is_held(self):
        self.site.drag((640, 360), (760, 360), steps=3)
        self.page.keyboard.press("b")
        self.assertEqual(self.site.caption.text_content(), "")
        self.page.mouse.up()
