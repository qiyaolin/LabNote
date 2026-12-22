"""Versioned worksheet attribution in a new temporary example notebook."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import planner
import planner_protocols
import vault


DAY = "2026-12-15"


def document():
    return dict(id="draft", kind="cloning", title="Document set",
                subjects=[dict(id=k, name="File "+k, design=dict(
                    construct_id="CT-"+k, design_id="DS-"+k, label="", file="")) for k in "AB"],
                items=[dict(id="local", title="Local notes", template="check",
                            rows=[dict(subject=k, day=DAY) for k in "AB"])])


def sheet(key, source, version, module="checklist"):
    return dict(id=key, title="Review "+key, template="check", autoInclude=False,
                origin=dict(id=source, version=version, module=module),
                rows=[dict(subject="B", day=DAY)])


class PlannerOriginTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve() / "Document examples"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)
        self.publish("alpha", 0, "First checklist")
        self.publish("alpha", 1, "Revised checklist")
        self.publish("beta", 0, "Separate checklist")

    def call(self, action, **fields):
        return planner.handle(self.root, self.db, dict(action=action, op=uuid4().hex, **fields))

    def publish(self, uid, rev, module_title):
        module = dict(id="checklist", title=module_title, template="check",
                      autoInclude=True, link=None, notes="")
        self.call("protocol", rev=rev, protocol=dict(id=uid, title="File review", modules=[module]))

    def test_canonical_origins_preserve_local_edits_and_manual_sheets(self):
        raw = document()
        raw["protocol"] = dict(id="alpha", version=1)
        a, b, c = sheet("a", "alpha", 1), sheet("b", "alpha", 2), sheet("c", "beta", 1)
        a["origin"].update(title="Forged name", moduleTitle="Forged module")
        c["link"] = "b"
        raw["items"].extend([a, b, c])
        with patch.object(planner_protocols, "get", wraps=planner_protocols.get) as fetch:
            saved, = self.call("publish", rev=0, plan=raw)["plans"]
            self.assertEqual(fetch.call_count, 3)
        self.assertEqual(saved["protocol"], dict(id="alpha", version=1, title="File review"))
        expected = [
            dict(id=uid, version=v, title="File review", module="checklist", moduleTitle=name)
            for uid, v, name in [("alpha", 1, "First checklist"), ("alpha", 2, "Revised checklist"),
                                 ("beta", 1, "Separate checklist")]
        ]
        self.assertEqual([i["origin"] for i in saved["items"][1:]], expected)
        self.assertEqual(saved["items"][3]["link"], "b")
        self.assertEqual(saved["items"][1]["title"], "Review a")
        preview = self.call("note", day=DAY)
        manual, *imported = preview["sources"]
        self.assertNotIn("origin", manual)
        self.assertNotIn("protocol", manual)
        local, *schedule = preview["note"]["plan"]
        self.assertNotIn("File review", local)
        for source, item, line in zip(expected, imported, schedule, strict=True):
            self.assertEqual(item["origin"], source)
            self.assertEqual(item["protocol"], {k: source[k] for k in ("id", "title", "version")})
            self.assertIn(f"File review v{source['version']} / {source['moduleTitle']}", line)
            self.assertIn("File B", line)
            self.assertNotIn("File A", line)

    def test_single_sheet_without_an_initial_protocol_keeps_its_source_after_archive(self):
        raw = document()
        raw["items"].append(sheet("import", "alpha", 2))
        saved, = self.call("save", rev=0, plan=raw)["plans"]
        self.assertNotIn("protocol", saved)
        self.call("publish", rev=saved["revision"], plan=saved)
        preview = self.call("stage", day=DAY)
        self.publish("alpha", 2, "Later title")
        self.call("approve", draft=preview["draft"], confirmation=preview["confirmation"])
        self.db.close()
        self.db = vault.connect(self.root)
        self.addCleanup(self.db.close)
        archive, = planner.state(self.db)["archives"]
        self.assertEqual(archive["sources"], preview["sources"])
        self.assertEqual(archive["record"], preview["note"])
        self.assertEqual(archive["sources"][1]["origin"]["version"], 2)
        self.assertIn("Revised checklist", archive["record"]["plan"][1])
        self.assertNotIn("Later title", str(archive))

    def test_unknown_or_malformed_sources_are_rejected_without_partial_write(self):
        raw = document()
        raw["protocol"] = dict(id="alpha", version=1)
        item = sheet("import", "alpha", 1)
        raw["items"].append(item)
        valid = item["origin"]
        for origin in (None, "alpha", {}, dict(valid, id="unknown"), dict(valid, id=[]),
                       dict(valid, version=True), dict(valid, version=1.0), dict(valid, version=3),
                       dict(valid, module=[]), dict(valid, module="unknown")):
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                item["origin"] = origin
                self.call("save", rev=0, plan=raw)
        item.update(origin=valid, template="review")
        with self.assertRaises(ValueError):
            self.call("publish", rev=0, plan=raw)
        self.assertEqual(planner.state(self.db)["plans"], [])

    def test_unscheduled_entry_retains_its_own_origin_in_english(self):
        raw = document()
        raw["protocol"] = dict(id="alpha", version=1)
        item = sheet("extra", "beta", 1)
        item["rows"][0]["day"] = None
        raw["items"].append(item)
        saved, = self.call("publish", rev=0, plan=raw)["plans"]
        self.call("record", rev=saved["revision"], id=saved["id"], item="extra",
                  subject="B", day=DAY, value="Corrected spelling")
        note = self.call("note", day=DAY)["note"]
        self.assertEqual(len(note["plan"]), 1)
        self.assertIn("File review v1 / Separate checklist", note["data"][0])
        self.assertNotIn("First checklist", str(note))

    def test_saved_local_sheets_can_be_replaced_by_the_first_protocol_only(self):
        raw = document()
        saved, = self.call("save", rev=0, plan=raw)["plans"]
        raw["items"] = [sheet("new", "alpha", 1)]
        raw["protocol"] = dict(id="alpha", version=1)
        bound, = self.call("save", rev=saved["revision"], plan=raw)["plans"]
        self.assertEqual(bound["protocol"]["version"], 1)
        raw["protocol"]["version"] = 2
        with self.assertRaises(ValueError):
            self.call("save", rev=bound["revision"], plan=raw)
        del raw["protocol"]
        with self.assertRaises(ValueError):
            self.call("save", rev=bound["revision"], plan=raw)
        self.assertEqual(planner.state(self.db)["plans"], [bound])


if __name__ == "__main__":
    unittest.main()
