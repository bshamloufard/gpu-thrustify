"""What the tests of the page share. They need npm run build and stay on loopback."""

import sys
import unittest
from pathlib import Path

from playwright.sync_api import ViewportSize, expect
from site_page import SitePage

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from browser import chromium, serve

TIMEOUT_MS = 7000


class SiteTest(unittest.TestCase):
    """Every test gets a page of its own and fails if that page has an uncaught error."""

    page_options = {"viewport": ViewportSize(width=1280, height=720)}

    @classmethod
    def setUpClass(cls):
        expect.set_options(timeout=TIMEOUT_MS)
        cls.url = cls.enterClassContext(serve())
        cls.browser = cls.enterClassContext(chromium())

    def setUp(self):
        self.page_errors = []
        self.page = self.browser.new_page(**self.page_options)
        self.page.set_default_timeout(TIMEOUT_MS)
        self.page.on("pageerror", lambda error: self.page_errors.append(str(error)))
        self.site = SitePage(self.page)

    def tearDown(self):
        self.page.close()
        self.assertEqual(self.page_errors, [])


class FlightTest(SiteTest):
    """Every test begins with the button at rest in the middle."""

    def setUp(self):
        super().setUp()
        with self.site.reduced_motion():
            self.site.open(self.url)
            self.site.wait_until("buttonRests")
