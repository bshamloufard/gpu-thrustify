"""Replay the same captured Chromium drag with and without the hand impulse.

Run python tests/throw.py after building the wasm32-unknown-unknown library.
"""

import json
import subprocess
from time import time

from browser import chromium


def setup(page):
    page.set_content("""
        <button id=power style="position:fixed;left:568px;top:336px;width:144px;height:48px">Power</button>
        <canvas id=effects></canvas>
    """)
    script = subprocess.check_output(
        [
            "node_modules/.bin/esbuild",
            "tests/throw.js",
            "--bundle",
            '--define:MODEL_ID="test"',
            "--loader:.wasm=binary",
            "--loader:.bin=binary",
        ],
        text=True,
    )
    page.add_script_tag(content=script)


def test_flick(page):
    session = page.context.new_cdp_session(page)

    def drag(x=640, dx=120, dy=0, *, hold=0, cancel=False):
        page.evaluate("reset()")
        # Give Chromium the same input times on busy and idle machines.
        start = time()

        def mouse(kind, fraction, ms):
            session.send(
                "Input.dispatchMouseEvent",
                {
                    "type": kind,
                    "button": "left",
                    "buttons": int(kind != "mouseReleased"),
                    "x": x + fraction * dx,
                    "y": 360 + fraction * dy,
                    "timestamp": start + ms / 1000,
                },
            )

        mouse("mousePressed", 0, 0)
        for step in range(1, 4):
            mouse("mouseMoved", step / 3, 16 * step)
        if cancel:
            page.keyboard.press("Escape")
        mouse("mouseReleased", 1, 52 + hold)

    drag()
    old, new = page.evaluate("[replay(true),replay(false)]")
    print(json.dumps({"spring_only": old, "with_flick": new}, indent=2))
    assert page.evaluate("actions().at(-1)") == 10
    assert old["vx"] < new["vx"] <= 6.00001
    assert old["peak"] < new["peak"]

    drag(694, 0, -100)
    angled = page.evaluate("replay(false)")
    assert angled["vy"] > 0 and angled["spin"] > 0

    drag(hold=100)
    assert page.evaluate("actions().at(-1)") == 5
    drag(cancel=True)
    assert page.evaluate("actions().at(-1)") == 5
    assert page.evaluate("!actions().includes(10)")

    page.keyboard.press("b")
    assert page.evaluate("control.aiming")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    assert page.evaluate("actions().at(-1)") == 9


if __name__ == "__main__":
    with chromium() as browser:
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        setup(page)
        test_flick(page)
