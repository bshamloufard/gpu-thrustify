"""Replay one drag of the button with and without the impulse of the hand.

Run python tests/throw.py after npm run build.
"""

import json
import subprocess
from pathlib import Path
from time import time
from typing import NamedTuple

from browser import chromium, serve
from playwright.sync_api import Page


class Throw(NamedTuple):
    peak: float
    vx: float
    vy: float
    spin: float


def main():
    with serve() as url, chromium() as browser:
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        open_page(page, url)
        check_impulse(page)
        check_spin(page)
        check_rest(page)


def open_page(page: Page, url: str):
    script = bundle_script()
    page.route(
        "**/main.js", lambda route: route.fulfill(content_type="text/javascript", body=script)
    )
    page.goto(url)
    page.wait_for_function("window.replay !== undefined")


def bundle_script() -> str:
    model_id = json.loads(Path("dist/version.json").read_text())["id"]
    command = [
        "node_modules/.bin/esbuild",
        "tests/throw.js",
        "--bundle",
        "--format=esm",
        f'--define:MODEL_ID="{model_id}"',
    ]
    return subprocess.check_output(command, text=True)


def check_impulse(page: Page):
    drag(page, x=640, dx=120, dy=0)
    assert page.evaluate("lastAction()") == "fling"
    spring_only = replay(page, with_impulse=False)
    with_flick = replay(page, with_impulse=True)
    result = {"spring_only": spring_only._asdict(), "with_flick": with_flick._asdict()}
    print(json.dumps(result, indent=2))
    assert spring_only.vx < with_flick.vx <= 6.00001
    assert spring_only.peak < with_flick.peak


def check_spin(page: Page):
    drag(page, x=694, dx=0, dy=-100)
    off_center = replay(page, with_impulse=True)
    assert off_center.vy > 0 and off_center.spin > 0


def check_rest(page: Page):
    drag(page, x=640, dx=120, dy=0, rest_ms=100)
    assert page.evaluate("lastAction()") == "release"


def drag(page: Page, x: float, dx: float, dy: float, rest_ms: float = 0):
    """The events carry their own times, so they are the same on a busy machine."""
    page.evaluate("startFlight()")
    session = page.context.new_cdp_session(page)
    pressed_at = time()
    for kind, share, ms in (
        ("mousePressed", 0, 0),
        ("mouseMoved", 1 / 3, 16),
        ("mouseMoved", 2 / 3, 32),
        ("mouseMoved", 1, 48),
        ("mouseReleased", 1, 52 + rest_ms),
    ):
        event = {
            "type": kind,
            "button": "left",
            "buttons": int(kind != "mouseReleased"),
            "x": x + share * dx,
            "y": 360 + share * dy,
            "timestamp": pressed_at + ms / 1000,
        }
        session.send("Input.dispatchMouseEvent", event)


def replay(page: Page, with_impulse: bool) -> Throw:
    return Throw(**page.evaluate("replay", with_impulse))


if __name__ == "__main__":
    main()
