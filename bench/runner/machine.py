import hashlib
import platform
import re

from cases import BROWSERS, SEED

from .build import DEPLOYED_COMMIT, DIST
from .commands import output

HARDWARE_FIELDS = re.compile(
    r"\s*(Model (Name|Identifier|Number)|Chip|Total Number of Cores|Memory"
    r"|Chipset Model|Metal Support|Resolution):"
)


def describe_machine() -> dict:
    profile = output("system_profiler", "SPHardwareDataType", "SPDisplaysDataType")
    return {
        "machine": platform.machine(),
        "macOS": output("sw_vers"),
        "hardware": [line.strip() for line in profile.splitlines() if HARDWARE_FIELDS.match(line)],
        "power": output("pmset", "-g", "batt").splitlines()[0],
        "browsers": {
            browser: browser_version(application) for browser, application in BROWSERS.items()
        },
        "rust": output("rustc", "-V"),
        "node": output("node", "-v"),
        "seed": SEED,
        "git": output("git", "rev-parse", "HEAD"),
        "base": DEPLOYED_COMMIT,
        "hashes": {
            file.name: hashlib.sha256(file.read_bytes()).hexdigest()
            for file in DIST.iterdir()
            if file.suffix in (".wasm", ".bin", ".wgsl", ".js")
        },
    }


def browser_version(application: str) -> str:
    info = f"/Applications/{application}.app/Contents/Info.plist"
    return output("plutil", "-extract", "CFBundleShortVersionString", "raw", info)
