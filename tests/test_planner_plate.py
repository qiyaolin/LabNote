"""Selected positions, worksheet identity and versioned provenance in a demo notebook."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_planner import TUE, WED
import planner
import vault


def plate_plan(uid="p2", plate="PL-02"):
    subjects = [{"id": key, "well": well} for key, well in
                (("first", "B03"), ("second", "H12"), ("third", "A01"))]
    return {
        "id": uid, "title": "Image records", "plate": plate, "subjects": subjects,
        "items": [{"id": "img", "template": "imaging", "title": "Images",
                   "notes": "Selected positions {subjects}",
                   "rows": [{"subject": s["id"], "day": TUE} for s in subjects]}],
    }


class PlannerPlateTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "Plate records"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)

    def call(self, action, **fields):
        if action in ("protocol", "save", "publish", "confirm", "move", "record"):
            fields["op"] = uuid4().hex
        return planner.handle(self.root, self.db, dict(action=action, **fields))

    def plan(self, uid="p2"):
        return next(p for p in planner.state(self.db)["plans"] if p["id"] == uid)

    def edit(self, action, subject, day=TUE, **fields):
        self.call(action, id="p2", item="img", subject=subject, day=day,
                  rev=self.plan()["revision"], **fields)

    def publish_protocol(self, rev, title):
        module = dict(id="images", template="imaging", title="Images",
                      notes="Selected positions {subjects}", link=None, autoInclude=True)
        self.call("protocol", rev=rev, protocol=dict(id="layout", title=title, modules=[module]))

    def test_only_selected_positions_are_present_in_plan_and_review(self):
        self.call("publish", rev=0, plan=plate_plan())
        plan = self.plan()
        self.assertEqual(plan["plate"], "PL-02")
        self.assertCountEqual([s["well"] for s in plan["subjects"]], ["A01", "B03", "H12"])
        self.assertCountEqual([r["subject"] for r in plan["items"][0]["rows"]],
                              ["first", "second", "third"])
        result = self.call("note", day=TUE)
        sheet, = result["sources"]
        self.assertCountEqual([r["subject"]["well"] for r in sheet["rows"]], ["A01", "B03", "H12"])
        self.assertEqual(len(result["note"]["pending"]), 3)
        self.assertNotIn("{subjects}", result["note"]["plan"][0])
        self.assertNotIn("A02", result["note"]["plan"][0])

    def test_invalid_and_duplicate_positions_are_rejected(self):
        for index, well in enumerate(("B03", "A00", "H13", "I01", "B3", "", None)):
            with self.subTest(well=well):
                plan = plate_plan(uid=f"bad-{index}")
                plan["subjects"][1]["well"] = well
                with self.assertRaises(ValueError):
                    self.call("publish", rev=0, plan=plan)
        self.assertEqual(planner.state(self.db)["plans"], [])

    def test_plate_identity_is_required_even_for_named_subjects(self):
        plan = plate_plan()
        del plan["plate"]
        for subject in plan["subjects"]:
            subject["name"] = subject.pop("well")
        with self.assertRaises(ValueError):
            self.call("publish", rev=0, plan=plan)
        with self.assertRaises(ValueError):
            self.call("publish", rev=0, plan=plate_plan(plate="  "))
        self.assertEqual(planner.state(self.db)["plans"], [])

    def test_same_position_and_local_ids_on_two_plates_are_independent(self):
        self.call("publish", rev=0, plan=plate_plan())
        self.call("publish", rev=0, plan=plate_plan("p3", "PL-03"))
        before = self.plan("p3")
        self.edit("record", "first", value="File 12")
        self.edit("confirm", "first", done=True)
        self.assertEqual(self.plan("p3"), before)
        note = self.call("note", day=TUE)["note"]
        self.assertEqual(len(note["plan"]), 2)
        self.assertEqual(len(note["completed"]), 1)
        self.assertIn("PL-02 / B03", note["completed"][0])
        self.assertIn("PL-03 / B03", " ".join(note["pending"]))
        self.assertNotIn("PL-03", " ".join(note["data"]))

    def test_one_confirmation_and_one_move_preserve_the_other_positions(self):
        self.call("publish", rev=0, plan=plate_plan())
        self.edit("confirm", "first", done=True)
        self.edit("move", "second", WED)
        self.edit("record", "third", value="File 17")
        rows = {r["subject"]: r for r in self.plan()["items"][0]["rows"]}
        self.assertEqual(rows["first"]["doneDay"], TUE)
        self.assertEqual((rows["second"]["day"], rows["second"]["originalDay"]), (WED, TUE))
        self.assertIsNone(rows["second"]["doneDay"])
        self.assertEqual(rows["third"]["day"], TUE)
        self.assertIsNone(rows["third"]["doneDay"])
        tue = self.call("note", day=TUE)["note"]
        self.assertEqual(len(tue["completed"]), 1)
        self.assertEqual(len(tue["pending"]), 1)
        self.assertIn("PL-02 / A01", tue["pending"][0])
        wed = self.call("note", day=WED)["sources"]
        self.assertEqual([r["subject"]["well"] for r in wed[0]["rows"]], ["H12"])

    def test_approved_english_note_preserves_plate_well_and_template(self):
        self.publish_protocol(0, "Image log")
        raw = plate_plan()
        raw["protocol"] = dict(id="layout", version=1)
        self.call("publish", rev=0, plan=raw)
        self.edit("record", "first", value="File 12")
        self.edit("confirm", "first", done=True)
        review = self.call("stage", day=TUE)
        self.assertEqual(self.db.execute("SELECT value FROM config WHERE key='demo'").fetchone()[0], "1")
        self.call("approve", draft=review["draft"], confirmation=review["confirmation"])
        self.publish_protocol(1, "Revised image log")
        self.db.close()
        self.db = vault.connect(self.root)
        self.addCleanup(self.db.close)
        archive, = planner.state(self.db)["archives"]
        note, sheet = archive["record"], archive["sources"][0]
        self.assertIn("Image log v1", note["plan"][0])
        self.assertIn("PL-02 / B03", note["completed"][0])
        self.assertIn("File 12", note["data"][0])
        self.assertIn("PL-02 / B03", note["data"][0])
        self.assertEqual(sheet["plate"], "PL-02")
        self.assertEqual(sheet["protocol"], dict(id="layout", title="Image log", version=1))
        subjects = {r["subject"]["id"]: r["subject"]["well"] for r in sheet["rows"]}
        self.assertEqual(subjects["first"], "B03")

    def test_template_revision_does_not_rebind_existing_drafts_or_plans(self):
        self.publish_protocol(0, "Image log")
        raw = plate_plan()
        raw["protocol"] = dict(id="layout", version=1)
        self.call("save", rev=0, plan=raw)
        draft = self.plan()
        self.publish_protocol(1, "Revised image log")
        self.assertEqual(self.plan(), draft)
        newer = dict(raw, protocol=dict(id="layout", version=2))
        with self.assertRaises(ValueError):
            self.call("publish", rev=draft["revision"], plan=newer)
        self.call("publish", rev=draft["revision"], plan=raw)
        self.assertEqual(self.plan()["protocol"], dict(id="layout", title="Image log", version=1))
        self.call("publish", rev=0, plan=dict(newer, id="p3", plate="PL-03"))
        self.assertEqual(self.plan("p3")["protocol"], dict(id="layout", title="Revised image log", version=2))
        self.assertEqual(self.plan()["protocol"], draft["protocol"])


if __name__ == "__main__":
    unittest.main()
