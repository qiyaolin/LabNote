"""Offline annotation review in a new disposable demo notebook."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CLI = Path(__file__).resolve().parents[1] / "scripts/labnote.py"
PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
WIDE = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII="
BAD_FILTER = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR4nGNl+A8AAREBBWRUW6oAAAAASUVORK5CYII="
IMAGE = {"id": "s1", "name": "Sample.png", "data": "data:image/png;base64," + PIXEL}
PROJECT = {"format": "labnote.wb", "version": 1, "recordId": "WB-01",
           "sources": [IMAGE], "lanes": [{"label": "X"}],
           "rows": [{"source": {"id": "s1"}, "sourceId": "s1"}, {"source": None}]}


class AnnotationArchive(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        folder = Path(tmp.name).resolve()
        self.home = folder / "notebook"
        self.project = folder / "panel.labnote.json"
        self.png = folder / "panel.png"
        self.png.write_bytes(base64.b64decode(PIXEL))
        self.call("demo", "--date", "2026-12-14")

    def call(self, *args, fails=False):
        out = subprocess.run([sys.executable, "-S", CLI, "--home", self.home, *args],
                             capture_output=True, text=True, encoding="utf-8")
        if fails:
            self.assertNotEqual(out.returncode, 0, out.stdout)
            self.assertNotIn("Traceback", out.stderr)
            return json.loads(out.stderr)["error"]
        self.assertEqual(out.returncode, 0, out.stderr)
        value = json.loads(out.stdout)
        self.assertNotIn("warning", value)
        return value

    def stage(self, project, uid="WB-01", fails=False):
        self.project.write_text(json.dumps(project), encoding="utf-8")
        return self.call("annotation", uid, "--project", self.project, "--png", self.png, fails=fails)

    def test_archives_a_pair_only_after_approval(self):
        before = self.call("get", "WB-01")["record"]
        full = dict(PROJECT, rows=[], pngSha256=hashlib.sha256(self.png.read_bytes()).hexdigest())
        preview = self.stage(full)
        key = preview["draft"]
        self.assertEqual(self.call("get", "WB-01")["record"], before)
        original = self.project.read_bytes()
        self.project.write_bytes(b"later edits")
        self.assertEqual(self.call("preview", key), preview)
        self.call("approve", key, "--confirm", preview["confirmation"])
        after = self.call("get", "WB-01")["record"]
        attached = after.pop("attachments")
        self.assertEqual(after, before)
        self.assertEqual(len(attached), 2)
        self.assertEqual((self.home / attached[0]).read_bytes(), original)
        self.assertEqual((self.home / attached[1]).read_bytes(), self.png.read_bytes())
        panel = self.stage(PROJECT)
        self.assertEqual(panel["changes"][0]["after"]["attachments"][:2], attached)
        self.assertEqual(len(panel["changes"][0]["after"]["attachments"]), 3)
        self.call("approve", panel["draft"], "--confirm", panel["confirmation"])
        self.assertIn("already", self.stage(PROJECT, fails=True))

    def test_one_review_for_full_gel_and_cropped_panel(self):
        raw = "SUkqAAgAAAA="
        image = dict(IMAGE, name="整图.tif", originalTiff="data:image/tiff;base64," + raw,
                     sha256=hashlib.sha256(base64.b64decode(raw)).hexdigest())
        self.project.write_text(json.dumps(dict(PROJECT, sources=[image])), encoding="utf-8")
        whole = self.png.with_name("full.png")
        whole.write_bytes(base64.b64decode(WIDE))
        inputs = ("annotation", "WB-01", "--project", self.project, "--png", whole, "--png")
        self.assertIn("identical", self.call(*inputs, whole, fails=True))
        self.png.write_bytes(b"broken")
        self.assertIn("PNG", self.call(*inputs, self.png, fails=True))
        self.assertFalse(list((self.home / "attachments").glob("*.png")))
        self.png.write_bytes(base64.b64decode(PIXEL))
        preview = self.call(*inputs, self.png)
        self.assertEqual(len(preview["changes"]), 1)
        self.assertNotIn("attachments", self.call("get", "WB-01")["record"])
        self.call("approve", preview["draft"], "--confirm", preview["confirmation"])
        attached = self.call("get", "WB-01")["record"]["attachments"]
        self.assertEqual([(self.home / path).read_bytes() for path in attached],
                         [path.read_bytes() for path in (self.project, whole, self.png)])

    def test_legacy_project_and_changed_snapshot(self):
        simple = {k: v for k, v in PROJECT.items() if k != "sources"}
        preview = self.stage(dict(simple, recordId="", rows=[{"source": IMAGE}]))
        paths = preview["changes"][0]["after"]["attachments"]
        (self.home / paths[0]).write_bytes(b"tampered")
        error = self.call("approve", preview["draft"], "--confirm", preview["confirmation"], fails=True)
        self.assertIn("checksum", error)
        self.assertNotIn("attachments", self.call("get", "WB-01")["record"])

    def test_rejects_bad_pairs_before_writing_files_or_drafts(self):
        old_drafts = self.call("list")["drafts"]
        old_files = list((self.home / "attachments").iterdir())
        for patch in (
            {"recordId": "WB-02"}, {"format": "other"}, {"version": True},
            {"sources": []}, {"sources": [dict(IMAGE, data="file:///etc/hosts")]},
            {"sources": [dict(IMAGE, sha256="0" * 64)]},
            {"sources": [IMAGE, IMAGE]}, {"rows": [{"source": {"id": "missing"}}]},
            {"rows": [{"sourceId": "bad"}]}, {"pngSha256": "0" * 64},
        ):
            with self.subTest(patch=patch):
                self.stage(dict(PROJECT, **patch), fails=True)
        for uid in ("IMG-01", "UNKNOWN"):
            self.assertIn("WB run", self.stage(dict(PROJECT, recordId=""), uid, fails=True))
        for data in (b"fake", base64.b64decode(PIXEL)[:-1], base64.b64decode(PIXEL) + b"x",
                     base64.b64decode(BAD_FILTER)):
            self.png.write_bytes(data)
            self.assertIn("PNG", self.stage(PROJECT, fails=True))
        self.assertEqual(self.call("list")["drafts"], old_drafts)
        self.assertEqual(list((self.home / "attachments").iterdir()), old_files)


if __name__ == "__main__":
    unittest.main()
