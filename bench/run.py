"""Build, measure every backend on this Mac and summarize the results."""

import argparse
import json
import os
import time
from pathlib import Path

from analyze import summarize
from charts import draw_charts
from runner.browser import run_in_browser
from runner.build import build, bundle
from runner.machine import describe_machine
from runner.native import run_native, run_native_energy, run_native_serial
from runner.sensors import install_macmon

ALL_MODES = (
    "baseline,integration,tune,confirm,core,serial,ui,frames,sustained,power,"
    "native,native-serial,native-energy"
)


def main() -> None:
    os.chdir(Path(__file__).resolve().parents[1])
    os.environ["PATH"] = f"{Path.home()}/.cargo/bin:{os.environ['PATH']}"
    options = parse_options()
    folder = options.folder
    modes = options.modes.split(",")
    page_modes = [mode for mode in modes if mode and not mode.startswith("native")]

    if not options.skip_build:
        build()
    elif options.bundle:
        bundle()
    folder.mkdir(exist_ok=True, parents=True)
    (folder / "machine.json").write_text(json.dumps(describe_machine(), indent=2))

    if "power" in modes:
        install_macmon()
    if page_modes:
        for browser in options.browsers.split(","):
            run_in_browser(folder, browser, page_modes, options.variants)
    if "native" in modes:
        run_native(folder)
    if "native-serial" in modes:
        run_native_serial(folder)
    if "native-energy" in modes:
        run_native_energy(folder)

    summarize(folder)
    draw_charts(folder)
    print(folder)


def parse_options() -> argparse.Namespace:
    default_folder = Path("runs") / time.strftime("%Y%m%d-%H%M%S")
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", type=Path, default=default_folder)
    parser.add_argument("--modes", default=ALL_MODES)
    parser.add_argument("--browsers", default="chrome,safari")
    parser.add_argument("--variants", default="")
    parser.add_argument("--skip-build", action="store_true")
    parser.add_argument("--bundle", action="store_true")
    return parser.parse_args()


if __name__ == "__main__":
    main()
