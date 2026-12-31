import json
import secrets
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread
from urllib.parse import urlencode

from cases import BROWSERS, SEED
from records import append_record

from .build import DIST
from .commands import run
from .sensors import sample_chip, sample_load, start_sampler

TIME_LIMIT_S = 1200
MAX_RECORD_BYTES = 32_000_000


def run_in_browser(folder: Path, browser: str, modes: list[str], variants: str) -> None:
    with PageServer(folder, browser, modes) as server:
        query = {"mode": ",".join(modes), "token": server.token, "seed": SEED, "variants": variants}
        url = f"http://127.0.0.1:{server.server_port}/bench.html?{urlencode(query)}"
        print("Starting", browser, modes, flush=True)
        run("open", "-na" if browser == "safari" else "-a", BROWSERS[browser], url)
        deadline = time.monotonic() + TIME_LIMIT_S
        while not server.finished.is_set():
            if time.monotonic() > deadline:
                server.finished.set()
                raise TimeoutError(url)
            server.handle_request()
        if server.chip_sampler:
            server.chip_sampler.join(3)
        if server.error:
            raise RuntimeError(server.error)


class PageServer(ThreadingHTTPServer):
    timeout = 0.3
    chip_sampler: Thread | None = None
    error: dict | None = None

    def __init__(self, folder: Path, browser: str, modes: list[str]):
        super().__init__(("127.0.0.1", 0), PageRequestHandler)
        self.folder = folder
        self.browser = browser
        self.modes = modes
        self.token = secrets.token_hex(16)
        self.finished = Event()

    def store(self, record: dict) -> None:
        mode, record_type = record["mode"], record["type"]
        if mode == "power" and record_type == "clock":
            self.start_samplers()
        append_record(self.folder / f"{self.browser}-{mode}.jsonl", record)
        label, error = record.get("label", ""), record.get("error", "")
        print(self.browser, mode, record_type, label, error, flush=True)

    def start_samplers(self) -> None:
        load_file = self.folder / f"{self.browser}-power-sensors.jsonl"
        chip_file = self.folder / f"{self.browser}-chip.jsonl"
        start_sampler(sample_load, load_file, self.finished, self.browser)
        self.chip_sampler = start_sampler(sample_chip, chip_file, self.finished)


class PageRequestHandler(SimpleHTTPRequestHandler):
    server: PageServer

    def __init__(self, *args):
        super().__init__(*args, directory=DIST)

    def log_message(self, *args) -> None:
        if self.command == "GET":
            print("GET", self.path.split("?")[0], flush=True)

    def end_headers(self) -> None:
        # Cross-origin isolation gives the page precise clocks.
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def do_POST(self) -> None:
        length = int(self.headers["Content-Length"])
        if self.path != f"/{self.server.token}" or length > MAX_RECORD_BYTES:
            return self.send_error(403)
        record = json.loads(self.rfile.read(length))
        if record["mode"] not in self.server.modes:
            return self.send_error(400)
        self.server.store(record)
        self.send_response(204)
        self.end_headers()

        is_last = record["type"] == "done" and record["mode"] == self.server.modes[-1]
        if record["type"] == "error":
            self.server.error = record
        if self.server.error or is_last:
            self.server.finished.set()
