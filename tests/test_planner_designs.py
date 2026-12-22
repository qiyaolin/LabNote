"""Per-target design references in disposable planner notebooks."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_planner import TUE, sample_plan
import planner
import vault


def design_plan(uid="p1"):
    plan = sample_plan()
    plan.update(id=uid, kind="cloning", title="Design references")
    for subject in plan["subjects"]:
        key = subject["id"].upper()
        subject["design"] = dict(construct_id=f"CT-{key}", design_id=f"DS-{key}1",
                                 label="v1", file=f"{key}.dna")
    plan["items"] = [dict(id="m1", template="check", title="Review", notes="",
                          rows=[dict(subject=s["id"], day=TUE) for s in plan["subjects"]])]
    return plan


class PlannerDesignTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "Demo references"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)

    def reopen(self):
        self.db.close()
        self.db = vault.connect(self.root)
        self.addCleanup(self.db.close)

    def call(self, action, **fields):
        return planner.handle(self.root, self.db, dict(action=action, **fields))

    def write(self, plan, action="save", rev=0):
        self.call(action, plan=plan, rev=rev, op=uuid4().hex)

    def plan(self, uid="p1"):
        return next(p for p in planner.state(self.db)["plans"] if p["id"] == uid)

    def test_reference_only_draft_reopens_and_edit_is_local(self):
        raw = design_plan()
        raw["items"] = []
        self.write(raw)
        self.reopen()
        draft = self.plan()
        self.assertEqual((draft["kind"], draft["status"]), ("cloning", "draft"))
        self.assertEqual(draft["subjects"], raw["subjects"])
        raw["subjects"][1]["name"] = "Revised display name"
        raw["subjects"][1]["design"].update(label="Initial", file="Project B/Original.dna")
        self.write(raw, rev=draft["revision"])
        self.reopen()
        self.assertEqual(self.plan()["subjects"], raw["subjects"])
        self.assertEqual(self.plan()["items"], [])
        self.assertEqual(self.call("note", day=TUE)["sources"], [])
        self.assertEqual(vault.load_records(self.db), {})
        self.assertEqual(vault.open_drafts(self.db), [])

    def test_reuse_and_new_revision_preserve_the_earlier_plan(self):
        self.write(design_plan(), "publish")
        original = self.plan()
        second = design_plan("p2")
        second["subjects"][0]["name"] = "Another display name"
        self.write(second, "publish")
        third = design_plan("p3")
        third["subjects"][0]["design"].update(design_id="DS-A2", label="v2", file="Revised.dna")
        self.write(third, "publish")
        self.reopen()
        self.assertEqual(self.plan("p2")["subjects"], second["subjects"])
        self.assertEqual(self.plan("p3")["subjects"], third["subjects"])
        self.assertEqual(self.plan(), original)

    def test_published_design_cannot_be_redefined_in_another_plan(self):
        self.write(design_plan(), "publish")
        self.reopen()
        original = self.plan()
        for field, value in (("file", "Moved.dna"), ("label", "Other"), ("construct_id", "CT-X")):
            with self.subTest(field=field):
                other = design_plan("p2")
                other["subjects"][0]["design"][field] = value
                with self.assertRaises(ValueError):
                    self.write(other, "publish")
                self.assertEqual(planner.state(self.db)["plans"], [original])

    def test_same_names_and_basenames_do_not_merge_but_duplicate_design_is_rejected(self):
        raw = design_plan()
        first, second, _ = raw["subjects"]
        second["name"] = first["name"]
        first["design"]["file"] = "A/Original.dna"
        second["design"]["file"] = "B/Original.dna"
        self.write(raw)
        draft = self.plan()
        self.assertEqual(draft["subjects"], raw["subjects"])
        second["design"]["design_id"] = first["design"]["design_id"]
        with self.assertRaises(ValueError):
            self.write(raw, rev=draft["revision"])
        self.assertEqual(self.plan(), draft)

    def test_invalid_ids_and_file_references_are_rejected_even_in_drafts(self):
        for key, value in (("design_id", ""), ("design_id", "ds-a1"), ("design_id", "CON"),
                           ("construct_id", "CT A"), ("construct_id", "1BAD"),
                           ("file", "A.dna.txt"), ("file", "../A.dna"),
                           ("file", r"A\..\B.dna"), ("file", "https://example.invalid/A.dna")):
            with self.subTest(key=key, value=value):
                raw = design_plan()
                raw["subjects"][0]["design"][key] = value
                with self.assertRaises(ValueError):
                    self.write(raw)
        self.assertEqual(planner.state(self.db)["plans"], [])
        raw = design_plan()
        raw["subjects"][0]["design"].update(label="", file="")
        self.write(raw)
        self.assertEqual(self.plan()["subjects"], raw["subjects"])

    def test_draft_rejects_missing_design_and_mixed_plate_identity(self):
        raw = design_plan()
        del raw["subjects"][1]["design"]
        with self.assertRaises(ValueError):
            self.write(raw)
        mixed = design_plan()
        mixed["plate"] = "PL-1"
        for i, subject in enumerate(mixed["subjects"], 1):
            subject["well"] = f"A{i:02d}"
        with self.assertRaises(ValueError):
            self.write(mixed)
        self.assertEqual(planner.state(self.db)["plans"], [])

    def test_archived_sources_retain_each_design_after_reopen(self):
        raw = design_plan()
        raw["subjects"][0]["design"]["file"] = r"C:\Demo notes\Original.dna"
        self.write(raw, "publish")
        preview = self.call("stage", day=TUE)
        self.assertEqual(self.db.execute("SELECT value FROM config WHERE key='demo'").fetchone()[0], "1")
        self.call("approve", draft=preview["draft"], confirmation=preview["confirmation"])
        self.reopen()
        archive, = planner.state(self.db)["archives"]
        sheet, = archive["sources"]
        self.assertEqual({r["subject"]["id"]: r["subject"]["design"] for r in sheet["rows"]},
                         {s["id"]: s["design"] for s in raw["subjects"]})


if __name__ == "__main__":
    unittest.main()
