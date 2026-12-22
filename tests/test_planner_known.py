"""Prior reference entries and dated observations in an isolated demo."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_planner_links import TUE, WED, linked_plan
import planner
import vault


class KnownReadingTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "Reference checks"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)
        self.plan = linked_plan()
        for row, value in zip(self.plan["items"][0]["rows"], ("0,00", "", "7.50")):
            row["known"] = value

    def call(self, action, **fields):
        return planner.handle(self.root, self.db, dict(action=action, **fields))

    def edit(self, action, day=TUE, subject="c", item="m1", **fields):
        rev = planner.state(self.db)["plans"][0]["revision"]
        self.call(action, item=item, subject=subject, id="p1", day=day,
                  rev=rev, op=uuid4().hex, **fields)

    def test_existing_reference_is_not_a_measurement_or_completion(self):
        self.call("save", plan=self.plan, rev=0, op=uuid4().hex)
        draft, = planner.state(self.db)["plans"]
        a, b, c = draft["items"][0]["rows"]
        self.assertEqual(a["known"], "0.00")
        self.assertNotIn("known", b)
        self.assertTrue(c["repeat"])
        self.assertEqual(c["known"], "7.50")
        self.call("publish", plan=draft, rev=1, op=uuid4().hex)
        review = self.call("note", day=TUE)
        source, linked = review["sources"]
        for row in source["rows"] + linked["rows"]:
            self.assertEqual((row["value"], row["valueDay"], row["doneDay"]), ("", None, None))
        a, b, c = (row["reference"] for row in linked["rows"])
        self.assertEqual((a["kind"], a["value"], a["valueDay"]), ("known", "0.00", None))
        self.assertEqual(b["value"], "")
        self.assertEqual((c["kind"], c["value"], c["valueDay"]), ("repeat", "", None))
        note = review["note"]
        self.assertIn("prior record 7.50", note["plan"][0])
        self.assertIn("remeasurement", note["plan"][0])
        self.assertIn("0.00 ng/µL (prior record)", note["data"][0])
        self.assertNotIn("7.50", str(note["data"]))
        self.assertEqual(note["completed"], [])

    def test_moved_reentry_does_not_backdate_references(self):
        self.call("publish", plan=self.plan, rev=0, op=uuid4().hex)
        self.edit("record", value="1.10")
        self.edit("record", value="")
        self.edit("move", day=WED)
        self.edit("record", day=WED, value="2,00")
        self.edit("record", day=WED, subject="a", value="3.0")
        earlier = self.call("note", day=TUE)
        a, _, c = (row["reference"] for row in earlier["sources"][1]["rows"])
        self.assertEqual((a["kind"], a["value"]), ("known", "0.00"))
        self.assertEqual((c["kind"], c["value"]), ("repeat", ""))
        self.assertNotIn("2.00", str(earlier))
        self.assertNotIn("3.0", str(earlier))
        self.edit("move", item="m2", day=WED)
        current = self.call("note", day=WED)
        ref = current["sources"][1]["rows"][0]["reference"]
        self.assertEqual((ref["value"], ref["valueDay"]), ("2.00", WED))
        self.assertNotIn("kind", ref)
        self.assertEqual(current["note"]["completed"], [])

    def test_bad_input_never_writes_a_partial_plan(self):
        for i, value in ((0, False), (0, 0), (0, "7x"), (0, "1.2,3"), (1, "3")):
            plan = linked_plan()
            plan["items"][i]["rows"][0]["known"] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.call("save", plan=plan, rev=0, op=uuid4().hex)
        self.assertEqual(planner.state(self.db)["plans"], [])

    def test_same_number_from_new_source_invalidates_a_prior_preview(self):
        self.call("publish", plan=self.plan, rev=0, op=uuid4().hex)
        preview = self.call("stage", day=TUE)
        self.edit("record", subject="a", value="0.00")
        with self.assertRaises(ValueError):
            self.call("approve", draft=preview["draft"], confirmation=preview["confirmation"])
        current = self.call("note", day=TUE)
        ref = current["sources"][1]["rows"][0]["reference"]
        self.assertEqual((ref["value"], ref["valueDay"]), ("0.00", TUE))
        self.assertNotIn("kind", ref)
        self.assertEqual(current["note"]["completed"], [])
