"""Films the loop that link previews play. It needs npm run build, ffmpeg and a GPU.

The flight is real. Four balls hit the button, one from each corner, and the pilot recovers. The
same four come again after exactly one loop, so the last frame leads back into the first.
"""

import argparse
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import Page

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
from browser import chromium, serve

FOLDER = Path(__file__).parent
WIDTH, HEIGHT = 1200, 630
SHOWN = {"width": 560, "height": 294}
# The walls are out of sight.
WINDOW = {"width": 1120, "height": 588}

FRAMES_PER_SECOND = 60
FRAME_MS = 10  # 0.6 of real time.
FRAMES_PER_SHOT = 80
SHOOT = 9  # Kind.Shot in web/flight/actions.ts
# Place and velocity in button widths, with y up.
SHOTS = [
    (2.622, 1.642, -8.832, -5.861),
    (-1.873, -1.628, 6.079, 6.251),
    (-2.556, 1.341, 9.07, -4.938),
    (1.863, -1.581, -6.828, 6.186),
]
LOOP_FRAMES = FRAMES_PER_SHOT * len(SHOTS)
LOOPS_BEFORE = 2
# Previews show this frame until the video has loaded. All around the button, jets are burning.
FIRST_FRAME = 146


def film(page: Page, frames: Path):
    page.add_style_tag(content="#panel { display: none }")
    for _ in range(200):
        page.evaluate("ms => nextFrame(ms)", FRAME_MS)
    start = LOOPS_BEFORE * LOOP_FRAMES + FIRST_FRAME
    left = (WINDOW["width"] - SHOWN["width"]) / 2
    top = (WINDOW["height"] - SHOWN["height"]) / 2
    # One more than the loop has, to compare it with the first.
    for frame in range(start + LOOP_FRAMES + 1):
        shot, wait = divmod(frame % LOOP_FRAMES, FRAMES_PER_SHOT)
        action = None if wait else [SHOOT, *SHOTS[shot]]
        page.evaluate("([ms, action]) => nextFrame(ms, action)", [FRAME_MS, action])
        if frame >= start:
            path = frames / f"{frame - start:03}.png"
            page.screenshot(path=path, clip={"x": left, "y": top, **SHOWN})


def ffmpeg(*args: str | Path):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *map(str, args)], check=True)


def encode(frames: Path, video: Path, poster: Path):
    colors = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
    tags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
    source = ["-framerate", FRAMES_PER_SECOND, "-i", frames / "%03d.png"]
    codec = ["-c:v", "libx264", "-preset", "veryslow", "-crf", 20, "-refs", 4, "-level", "4.1"]
    ffmpeg(*source, "-frames:v", LOOP_FRAMES, "-vf", colors, *codec, *tags,
           "-movflags", "+faststart", video)  # fmt: skip
    ffmpeg("-i", frames / "000.png", "-q:v", 2, poster)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=FOLDER)
    parser.add_argument("--frames", type=Path, help="keep the frames in this folder")
    args = parser.parse_args()
    with (
        TemporaryDirectory() as temporary,
        serve() as url,
        chromium("--use-angle=metal") as browser,
    ):
        frames = args.frames or Path(temporary)
        frames.mkdir(parents=True, exist_ok=True)
        page = browser.new_page(viewport=WINDOW, device_scale_factor=WIDTH / SHOWN["width"])
        page.add_init_script(path=FOLDER / "clock.js")
        page.goto(url)
        page.wait_for_function("window.flightTrace !== undefined")
        if page.locator("#exhaust").is_hidden():
            raise RuntimeError("The exhaust needs WebGL.")
        film(page, frames)
        encode(frames, args.out / "preview-v1.mp4", args.out / "preview-v1.jpg")


if __name__ == "__main__":
    main()
