"""The page that b3n.ai serves at /thrustify, with what link previews need."""

import re
import shutil
import sys
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect
from site_test import SiteTest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from browser import serve

HOSTED = Path("dist/hosted")
ADDRESS = "https://b3n.ai/thrustify"


class HostedTest(SiteTest):
    def setUp(self):
        super().setUp()
        root = Path(self.enterContext(TemporaryDirectory()))
        shutil.copytree(HOSTED, root / "thrustify")
        # The host has no redirect to a slash, so relative links would miss the folder.
        shutil.copy(HOSTED / "index.html", root / "index.html")
        self.site.open(self.enterContext(serve(root)))

    def test_the_button_flies(self):
        self.site.wait_until("buttonRests")
        self.site.power.click()
        expect(self.site.power).to_have_text("Turn on AI")

    def test_the_source_is_a_file_of_its_own(self):
        link = self.site.source.evaluate("link => link.href")
        self.assertTrue(link.endswith("/thrustify/source.zip"))
        archive = ZipFile(BytesIO(self.page.request.get(link).body()))
        self.assertIn("thrustify/README.md", archive.namelist())

    def test_the_preview_has_its_files(self):
        head = (HOSTED / "index.html").read_text().split("</head>")[0]
        tags = dict(re.findall(r'property="(og:[\w:]+)"\s+content="([^"]*)"', head))
        self.assertEqual(tags["og:url"], ADDRESS)
        size = (HOSTED / "index.html").stat().st_size
        for name in ("og:image", "og:video"):
            file = tags[name].removeprefix(ADDRESS + "/")
            size += (HOSTED / file).stat().st_size
        # Apple allows 10 MB for a page with all of its media.
        self.assertLess(size, 10_000_000)

    def test_only_this_page_has_a_preview(self):
        for page in ("dist/index.html", "dist/Thrustify.html"):
            self.assertNotIn('property="og:', Path(page).read_text())
