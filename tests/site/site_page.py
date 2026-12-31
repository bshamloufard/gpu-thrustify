"""The page as a visitor sees it: its parts, what to do with them and what to wait for."""

import re
from contextlib import contextmanager
from pathlib import Path
from typing import NamedTuple

from playwright.sync_api import FloatRect, Locator, Page, expect
from recording import Event, Recording

PROBES = Path(__file__).with_name("probes.js")
VERDICT = re.compile("wins by|tie|made it")

type Place = tuple[float, float]

# The palette in web/base.css.
INK = [12, 12, 12]
HEAT = [255, 74, 18]
YOU = [28, 67, 255]


class Outcome(NamedTuple):
    broken_jets: int
    verdict: str


class Watch:
    """A probe that the page asks in every frame."""

    def __init__(self, page: Page, probe: str, *args):
        self.page = page
        self.watched = page.evaluate_handle(
            "([probe, args]) => probes.watch(probe, ...args)", [probe, args]
        )

    def wait(self):
        self.page.wait_for_function("watched => watched.seen", arg=self.watched)

    def was_seen(self) -> bool:
        return self.watched.evaluate("watched => watched.seen")


class SitePage:
    def __init__(self, page: Page):
        self.page = page
        page.add_init_script(path=PROBES)

        self.power = page.locator("#power")
        self.foot = page.locator("#craft .foot")
        self.hulls = page.locator(".hull")
        self.flying_ball = page.locator("#screen[data-shot]")
        self.exhaust = page.locator("#exhaust")
        self.timeline = page.locator("#timeline")
        self.caption = page.locator("#caption")

        self.panel = page.locator("#panel")
        self.toggle = page.locator("#panel-toggle")
        self.panel_content = page.locator("#panel-content")
        self.closeup = page.locator("#closeup")
        self.jets = page.locator("#closeup button")
        self.cut_jets = page.locator('#closeup [aria-pressed="false"]')
        self.load = page.locator("#load")
        self.distance = page.locator("#distance")
        self.history = page.locator("#history")
        self.outcomes = page.locator("#outcomes")

        self.toolbar = page.locator("#toolbar")
        self.gravity = page.locator("#gravity")
        self.surprise = page.locator("#surprise")
        self.shoot = page.locator("#shoot")
        self.race = page.locator("#race")
        self.sweep = page.locator("#sweep")
        self.save = page.locator("#save")
        self.import_file = page.locator("#import")
        self.source = page.locator("#source")
        self.pause = page.locator("#pause")
        self.reset = page.locator("#reset")
        self.step = page.locator("#step")
        self.again = page.locator("#again")
        self.slow = page.locator("#slow")
        self.resume = page.locator("#resume")

    def open(self, url: str):
        self.page.goto(url)
        self.wait_until_loaded()

    def wait_until_loaded(self):
        self.page.wait_for_function("window.flightTrace !== undefined")

    @contextmanager
    def reduced_motion(self):
        """Nothing glides or flies in, so that a test does not have to wait for it."""
        self.page.emulate_media(reduced_motion="reduce")
        yield
        self.page.emulate_media(reduced_motion="no-preference")

    def open_panel(self):
        self.toggle.click()
        expect(self.panel).to_have_attribute("data-page", "fly")

    def open_race(self):
        self.open_panel()
        self.race.click()
        expect(self.panel).to_have_attribute("data-page", "race")

    def open_review(self):
        self.open_panel()
        self.sweep.click()
        expect(self.panel).to_have_attribute("data-page", "review")

    def save_flight(self) -> Recording:
        with self.page.expect_download() as download:
            self.save.click()
        return Recording.parse(download.value.path().read_text())

    def recorded_events(self) -> list[Event]:
        self.open_review()
        return self.save_flight().events

    def outcome(self, broken_jets: int) -> Locator:
        return self.outcomes.locator(f'[data-mask="{broken_jets}"]')

    def drag(self, start: Place, end: Place, steps: int = 1):
        """Presses at the start and moves to the end. Letting go is up to the test."""
        self.page.mouse.move(*start)
        self.page.mouse.down()
        self.page.mouse.move(*end, steps=steps)

    def wait_until(self, probe: str, *args):
        self.page.wait_for_function("([probe, args]) => probes[probe](...args)", arg=[probe, args])

    def wait_while(self, probe: str, *args):
        self.page.wait_for_function("([probe, args]) => !probes[probe](...args)", arg=[probe, args])

    def watch(self, probe: str, *args) -> Watch:
        return Watch(self.page, probe, *args)

    @contextmanager
    def expect_shot(self):
        shot = self.watch("ballFlies")
        yield
        shot.wait()
        self.wait_while("ballFlies")

    @contextmanager
    def expect_no_shot(self):
        shot = self.watch("ballFlies")
        yield
        self.page.wait_for_timeout(250)
        assert not shot.was_seen()

    def wait_for_guide(self, x: float, y: float):
        """The guide is what a pull draws: the ball, a thread to the hand and a path."""
        self.wait_until("showsColor", "#effects", YOU, pixel_at(x, y), 1)

    def wait_for_no_guide(self, x: float, y: float):
        self.wait_while("isPainted", "#effects", pixel_at(x, y))

    def wait_for_weight(self, text: str):
        """The weight in words, and that it is drawn on the button."""
        expect(self.load).to_have_attribute("aria-valuetext", text)
        if text == "None":
            self.wait_while("isPainted", "#craft .load")
        else:
            self.wait_until("showsColor", "#craft .load", YOU)

    def wait_for_outcomes(self) -> list[Outcome]:
        expect(self.outcomes).to_have_attribute("aria-busy", "false", timeout=30000)
        tiles = self.outcomes.locator("button").evaluate_all(
            "tiles => tiles.map(({ dataset }) => [+dataset.mask, dataset.result])"
        )
        return [Outcome(*tile) for tile in tiles]


def pixel_at(x: float, y: float) -> FloatRect:
    return FloatRect(x=x, y=y, width=1, height=1)


def center(part: Locator) -> Place:
    box = part.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
