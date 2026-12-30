"""Local browser fixtures for the site, input and GPU checks."""

import shutil
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


class LocalHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


@contextmanager
def serve(directory: Path = Path("dist")):
    if not (directory / "index.html").is_file():
        raise FileNotFoundError(
            f"Missing {directory}/index.html. Run npm run build first."
        )
    handler = partial(LocalHandler, directory=directory)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/"
        finally:
            server.shutdown()


@contextmanager
def chromium(*flags: str):
    with (
        sync_playwright() as pw,
        pw.chromium.launch(
            executable_path=shutil.which("chromium"), args=list(flags)
        ) as browser,
    ):
        yield browser
