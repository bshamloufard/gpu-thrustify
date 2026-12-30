"""Run python tests/site.py after npm run build. All traffic stays on loopback."""

import json
import math
import re
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile

from browser import chromium, serve
from playwright.sync_api import Page, expect


def center(button):
    box = button.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def resting(page):
    page.wait_for_function("""() => {
      const b = document.querySelector('#power').getBoundingClientRect();
      return Math.hypot(b.x+b.width/2-innerWidth/2,b.y+b.height/2-innerHeight/2)<0.1
          && Math.abs(b.width-144)<0.1 && Math.abs(b.height-48)<0.1;
    }""")


def startup(page: Page, url, held=False):
    # Leave the local model request pending through the first click.
    pending = []
    page.route("**/pilot.bin", lambda route: pending.append(route))
    page.goto(url, wait_until="domcontentloaded")
    power = page.locator("#power")
    expect(page.locator("button:visible")).to_have_count(2)
    expect(page.locator("#tools")).to_be_visible()
    expect(power).to_have_text("Turn off AI")
    expect(power).to_have_css("background-color", "rgb(0, 0, 0)")
    expect(page.locator("#dot, #copies")).to_have_count(0)
    assert power.bounding_box() == {"x": 568, "y": 336, "width": 144, "height": 48}
    if held:
        page.locator("#tools").click()
        expect(page.locator("#panel")).to_have_attribute("aria-busy", "true")
        page.locator("#close").click()
        page.mouse.move(*center(power))
        page.mouse.down()
    else:
        power.click()
    assert len(pending) == 1
    pending.pop().continue_()
    page.unroute("**/pilot.bin")
    page.wait_for_function("() => !!window.flightTrace")
    if held:
        page.mouse.up()
        expect(power).to_have_text("Turn on AI")
        return
    expect(power).to_have_text("Turn on AI")
    page.wait_for_function(
        "() => document.querySelector('#power').getBoundingClientRect().top>355"
    )
    # Release after the accelerating target has moved well clear of the pointer.
    page.mouse.click(*center(power), delay=220)
    expect(power).to_have_text("Turn off AI")
    expect(page.locator("#tools")).to_be_visible()
    resting(page)


def guide_visible(page: Page, x, y, visible=True):
    page.wait_for_function(
        """([x,y,visible]) => {
        const canvas = document.querySelector('#effects');
        const scale = canvas.width / innerWidth;
        const pixel = canvas.getContext('2d').getImageData(x*scale,y*scale,1,1).data;
        return (pixel[0] > 200 && pixel[1] < 100 && pixel[3] > 40) === visible;
    }""",
        arg=[x, y, visible],
    )


def ball(page: Page):
    shot = page.locator("#screen[data-shot]")
    page.locator("#power").press("b")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    expect(shot).to_have_count(1)
    expect(shot).to_have_count(0)
    page.keyboard.press("r")

    def pull(distance):
        page.mouse.move(280, 360)
        page.mouse.down()
        page.mouse.move(280 - distance, 360)

    page.mouse.click(280, 360)
    pull(72)
    guide_visible(page, 280, 360)
    # The hollow marker touches the left edge of the hovering button.
    guide_visible(page, 550, 360)
    page.mouse.move(281, 359)
    page.mouse.up()
    guide_visible(page, 280, 360, False)
    pull(80)
    page.keyboard.press("Escape")
    page.mouse.up()
    guide_visible(page, 280, 360, False)

    for distance in (30, 90, 120, 240):
        pull(distance)
        if distance >= 120:
            # Even a double-length pull stops at the same 120 px handle.
            guide_visible(page, 160, 360)
            guide_visible(page, 140, 360, False)
        page.wait_for_timeout(250)
        page.mouse.up()
        expect(shot).to_have_count(1)
        expect(shot).to_have_count(0)
        # Contact can end the shot one frame before the rectangle starts moving.
        page.wait_for_function(
            "x => document.querySelector('#power').getBoundingClientRect().x > x",
            arg=1000 if distance >= 120 else 580,
        )
        resting(page)

    # A release over the button belongs to the pointer that started outside it.
    pull(-360)
    page.mouse.up()
    expect(shot).to_have_count(1)
    expect(shot).to_have_count(0)
    expect(page.locator("#power")).to_have_text("Turn off AI")
    page.locator("#tools").click()
    page.locator("#inspect-tab").click()
    panel = page.locator("#recordings summary")
    panel.click()
    with page.expect_download() as request:
        page.locator("#save").click()
    events = json.loads(request.value.path().read_text())["events"]
    assert [e[1] for e in events] == [9, 9, 9, 9, 9]
    for (_, _, x, y, vx, vy), speed in zip(events, [3, 9, 12, 12, -12], strict=True):
        assert (x, y) == (-2.5, 0)
        assert math.isclose(vx, speed) and vy == 0
    panel.click()
    page.keyboard.press("Escape")


def controls(page: Page):
    page.keyboard.press("r")
    page.locator("#tools").click()
    page.locator("#play-tab").click()
    page.locator("#gravity").click()
    expect(page.locator("#gravity")).to_be_checked()
    jets = page.locator("#rig button")
    expect(jets).to_have_count(8)
    for jet in jets.all():
        jet.click()
    expect(page.locator("#healthy")).to_have_text("0 of 8 working")
    jets.first.click()
    expect(page.locator("#healthy")).to_have_text("1 of 8 working")
    for _ in range(5):
        page.locator("#weight").press("ArrowRight")
    expect(page.locator("#payload")).to_have_text("+25%")
    mount = page.locator("#mount")
    mount.press("ArrowLeft")
    assert mount.locator("i").evaluate("node=>node.style.left") == "95%"
    page.locator("#inspect-tab").click()
    expect(page.locator("#bars > div")).to_have_count(8)
    expect(page.locator("#bars .broken")).to_have_count(7)
    expect(page.locator("#line")).to_have_attribute("d", re.compile("^M.*L"))
    page.emulate_media(reduced_motion="reduce")
    page.locator("#pause").click()
    before = page.evaluate("flightTrace().frames.at(-1)[3]")
    page.evaluate("resetTrace()")
    page.locator("#power").press("ArrowLeft")
    page.locator("#step").click()
    page.wait_for_function("n => flightTrace().frames.at(-1)?.[3] === n+4", arg=before)
    assert len(page.evaluate("flightTrace().inputs")) == 1
    page.locator("#technical summary").click()
    expect(page.locator("#memory i[title]")).to_have_count(32)
    expect(page.locator("#model")).to_have_text(re.compile("[0-9a-f]{16}"))
    page.emulate_media(reduced_motion="no-preference")
    with page.expect_download() as request:
        page.locator("#source").click()
    with ZipFile(request.value.path()) as archive:
        root = "thrustify/" if "thrustify/" in archive.namelist() else ""
        assert (
            archive.read(root + "models/pilot.bin")
            == Path("dist/pilot.bin").read_bytes()
        )

    page.locator("#play-tab").click()
    page.locator("#restart").click()
    expect(page.locator("#panel")).to_be_visible()
    expect(page.locator("#healthy")).to_have_text("8 of 8 working")
    expect(page.locator("#weight")).to_have_value("0")
    expect(page.locator("#placement")).to_be_hidden()
    page.locator("#surprise").click()
    expect(page.locator("#healthy")).to_have_text("7 of 8 working")
    expect(page.locator("#placement")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#panel")).to_be_hidden()
    page.locator("#reset").click()
    resting(page)


def sweep(page: Page):
    page.wait_for_function(
        "() => document.querySelectorAll('#grid button').length===256", timeout=30000
    )
    tiles = page.locator("#grid button").evaluate_all(
        "nodes=>nodes.map(n=>[n.title,n.dataset.result])"
    )
    masks = [int(re.search("[01]{8}", title)[0], 2) for title, _ in tiles]
    assert set(masks) == set(range(256))
    recovered = sum(result == "1" for _, result in tiles)
    expect(page.locator("#summary")).to_contain_text(f"{recovered} of 256")
    expect(page.locator("#paths")).to_be_in_viewport(ratio=1)
    for i, mask in enumerate(masks):
        if i % 16:
            assert (mask ^ masks[i - 1]).bit_count() == 1
        if i >= 16:
            assert (mask ^ masks[i - 16]).bit_count() == 1
    page.locator('#grid button[title*="11111111"]').click()
    expect(page.locator("#outcome")).to_have_text("No lift")
    expect(page.locator("#explanation")).to_contain_text("Mask 11111111")
    page.locator("#scrub").press("Home")
    expect(page.locator("#scrub")).to_have_value("0")
    page.locator("#exit").click()
    return tiles


def race(page: Page, url):
    page.goto(url)
    page.locator("#tools").click()
    page.get_by_role("tab", name="AI race").click()
    result = page.locator("#race-result")
    expect(result).to_contain_text("Who gets back first")
    expect(page.locator(".scoreboard span")).to_have_text(["Flying", "Flying"])
    expect(result).to_contain_text("wins by")
    times = page.locator(".scoreboard b")
    first = times.all_text_contents()
    assert all(1 <= float(t.split()[0]) <= 5 for t in first)
    page.locator("#replay-race").click()
    expect(result).to_contain_text("half speed")
    expect(result).to_contain_text("wins by", timeout=11000)
    assert times.all_text_contents() == first

    page.emulate_media(reduced_motion="reduce")
    page.locator("#new-throw").click()
    expect(result).to_have_text(re.compile("wins by|tie|made it"))
    previous = None
    for lane in page.locator(".lane canvas").all():
        x, y = center(lane)
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 155, y - 70)
        expect(result).to_have_text("Release to launch")
        expect(times).to_have_text(["100%", "100%"])
        page.mouse.up()
        expect(result).to_contain_text("wins by")
        current = times.all_text_contents()
        assert current != first
        if previous:
            assert current == previous
        previous = current
    page.emulate_media(reduced_motion="no-preference")
    page.locator("#replay-race").click()
    page.keyboard.press("Escape")
    expect(page.locator("#panel")).to_be_hidden()
    expect(page.locator("#reset")).to_be_hidden()
    resting(page)


def challenge(page: Page, url):
    page.set_viewport_size({"width": 1060, "height": 620})
    page.wait_for_function("document.querySelector('#screen').clientWidth === 1060")
    page.keyboard.press("r")
    power = page.locator("#power")
    x, y = center(power)
    page.mouse.move(x + 43, y + 10)
    page.mouse.down()
    page.mouse.move(x + 215, y - 130, steps=9)
    page.mouse.up()
    expect(power).to_have_text("Turn off AI")
    assert center(power)[0] > x + 8
    power.press("ArrowLeft")
    page.locator("#tools").click()
    page.locator("#inspect-tab").click()
    page.locator("#recordings summary").click()
    with page.expect_download() as request:
        page.locator("#save").click()
    replay = request.value.path().read_text()
    kinds = [row[1] for row in json.loads(replay)["events"]]
    assert {4, 8} <= set(kinds) and set(kinds) & {5, 10} and 0 not in kinds
    page.locator("#sweep").click()
    results = sweep(page)
    # Replay the same exact input history on a different viewport.
    page.set_viewport_size({"width": 839, "height": 639})
    page.goto(url + "#" + quote(replay, safe=""))
    page.reload()
    assert sweep(page) == results
    page.locator("#import").set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": b'{"v":-1}'}
    )
    expect(page.locator("#notice")).to_contain_text("Unsupported replay")


def touch(page: Page, url):
    page.goto(url)
    page.wait_for_function("() => !!window.flightTrace")
    power = page.locator("#power")
    resting(page)
    page.touchscreen.tap(*center(power))
    expect(power).to_have_text("Turn on AI")
    page.wait_for_function(
        "() => document.querySelector('#power').getBoundingClientRect().top>770"
    )
    page.touchscreen.tap(*center(power))
    expect(page.locator("#tools")).to_be_visible()
    resting(page)
    # On the next fall the tools must not cover the resting button.
    page.touchscreen.tap(*center(power))
    expect(power).to_have_text("Turn on AI")
    page.wait_for_function(
        "() => document.querySelector('#power').getBoundingClientRect().bottom>843"
    )
    page.wait_for_timeout(250)
    x, y = center(power)
    assert (
        page.evaluate("([x,y])=>document.elementFromPoint(x,y).id", [x, y]) == "power"
    )
    page.touchscreen.tap(x, y)
    expect(power).to_have_text("Turn off AI")
    resting(page)
    session = page.context.new_cdp_session(page)

    def send(kind, points):
        session.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touch" + kind,
                "touchPoints": [{"x": x, "y": y} for x, y in points],
            },
        )

    send("Start", [(195, 640)])
    send("Move", [(195, 720)])
    guide_visible(page, 195, 640)
    send("Cancel", [])
    guide_visible(page, 195, 640, False)
    send("Start", [(195, 640)])
    send("Move", [(195, 795)])
    guide_visible(page, 195, 640)
    guide_visible(page, 195, 738)
    guide_visible(page, 195, 760, False)
    send("End", [])
    expect(page.locator("#screen[data-shot]")).to_have_count(1)
    expect(page.locator("#screen[data-shot]")).to_have_count(0)
    resting(page)
    send("Start", [(195, 422)])
    send("Move", [(198, 425)])
    send("Cancel", [])
    expect(power).to_have_text("Turn off AI")
    send("Start", [(195, 422)])
    for dy in range(20, 151, 25):
        send("Move", [(195, 422 - dy)])
    send("End", [])
    expect(power).to_have_text("Turn off AI")
    assert center(power)[1] < 412
    page.locator("#reset").tap()
    page.locator("#tools").tap()
    expect(page.locator("#power")).to_be_in_viewport()
    page.locator("#inspect-tab").tap()
    expect(page.locator("#chart")).to_be_in_viewport(ratio=1)
    page.locator("#race-tab").tap()
    expect(page.locator("#race-result")).to_contain_text("Who gets back first")
    expect(page.locator("#new-throw")).to_be_in_viewport(ratio=1)
    x, y = center(page.locator("#tiny canvas"))
    send("Start", [(x, y)])
    send("Move", [(x - 100, y - 30)])
    expect(page.locator(".scoreboard b")).to_have_text(["100%", "100%"])
    send("End", [])
    expect(page.locator("#race-result")).to_contain_text("wins by")
    page.locator("#inspect-tab").tap()
    page.locator("#recordings summary").tap()
    page.locator("#sweep").tap()
    sweep(page)
    page.locator("#close").tap()
    page.set_viewport_size({"width": 844, "height": 390})
    resting(page)


def standalone(page: Page, url):
    # Fulfill only the document. All other resources must be embedded.
    page.context.set_offline(True)
    page.route(
        url,
        lambda route: route.fulfill(
            path="dist/Thrustify.html", content_type="text/html; charset=utf-8"
        ),
    )
    page.goto(url)
    page.wait_for_function("() => !!window.flightTrace")
    # The canvas is usable even before the first power cycle.
    page.mouse.move(280, 360)
    page.mouse.down()
    page.mouse.move(164, 360)
    guide_visible(page, 280, 360)
    page.mouse.up()
    page.wait_for_function(
        "() => document.querySelector('#power').getBoundingClientRect().x > 570"
    )
    resting(page)
    page.locator("#power").click()
    page.keyboard.press("Space")
    page.locator("#tools").click()
    page.locator("#race-tab").click()
    expect(page.locator("#race-result")).to_contain_text("wins by")
    page.locator("#inspect-tab").click()
    page.locator("#recordings summary").click()
    page.locator("#sweep").click()
    sweep(page)


def main():
    with serve() as url, chromium() as browser:
        errors = []
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.set_default_timeout(7000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        race(page, url)
        startup(page, url)
        ball(page)
        controls(page)
        challenge(page, url)
        page.goto("about:blank")
        page.set_viewport_size({"width": 1280, "height": 720})
        startup(page, url, held=True)
        page.close()
        mobile = browser.new_page(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        )
        mobile.set_default_timeout(7000)
        mobile.on("pageerror", lambda e: errors.append(str(e)))
        touch(mobile, url)
        mobile.close()
        offline = browser.new_page()
        offline.on("pageerror", lambda e: errors.append(str(e)))
        standalone(offline, url + "Thrustify.html")
        assert not errors, errors
        print("Headless Chromium, touch emulation and standalone build passed.")


if __name__ == "__main__":
    main()
