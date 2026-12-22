"""Daily review and explicit approvals for fictional data in disposable demo notebooks."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_planner import TUE, WED, sample_plan
import journal
import planner
import vault


def edit(action, subject, day=TUE, **fields):
    return dict(action=action, item="m1", subject=subject, day=day, **fields)


class PlannerReviewTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "Demo review"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)
        self.call("publish", plan=sample_plan(), rev=0, op=uuid4().hex)

    def reopen(self):
        self.db.close()
        self.db = vault.connect(self.root)
        self.addCleanup(self.db.close)

    def call(self, action, **fields):
        return planner.handle(self.root, self.db, dict(action=action, **fields))

    def apply(self, *edits):
        plan = planner.state(self.db)["plans"][0]
        return self.call("apply", id=plan["id"], rev=plan["revision"], op=uuid4().hex,
                         edits=list(edits))

    def approve_demo(self, preview):
        self.assertEqual(self.db.execute("SELECT value FROM config WHERE key='demo'").fetchone()[0], "1")
        return self.call("approve", draft=preview["draft"], confirmation=preview["confirmation"])

    def test_stage_is_only_a_preview_even_after_reopening(self):
        self.apply(edit("record", "b", value="31.20"))
        draft = self.call("note", day=TUE)
        self.assertEqual(draft["note"]["completed"], [])
        self.assertIn("31.20 ng/µL", draft["note"]["data"][0])
        self.assertIn("Card 2", draft["note"]["data"][0])
        self.assertEqual(vault.open_drafts(self.db), [])
        preview = self.call("stage", day=TUE)
        self.assertEqual(preview["note"], draft["note"])
        self.assertIsNone(preview["before"])
        self.reopen()
        self.assertEqual(vault.load_records(self.db), {})
        self.assertEqual(planner.state(self.db)["archives"], [])
        self.assertEqual(journal.preview(self.root, self.db, preview["draft"])["confirmation"],
                         preview["confirmation"])

    def test_only_the_exact_approval_can_archive_a_review_once(self):
        self.apply(edit("confirm", "a", done=True))
        preview = self.call("stage", day=TUE)
        self.reopen()
        with self.assertRaises(ValueError):
            self.approve_demo(dict(preview, confirmation="incorrect"))
        self.assertEqual(vault.load_records(self.db), {})
        self.approve_demo(preview)
        with self.assertRaises(ValueError):
            self.approve_demo(preview)
        with self.assertRaises(ValueError):
            self.call("stage", day=TUE)
        self.assertEqual(vault.load_records(self.db), {preview["note"]["id"]: preview["note"]})
        self.assertEqual(len(planner.state(self.db)["archives"]), 1)

    def test_correcting_a_reading_invalidates_the_old_preview(self):
        self.apply(edit("record", "a", value="31.20"))
        stale = self.call("stage", day=TUE)
        self.apply(edit("record", "a", value="33.00"))
        self.reopen()
        with self.assertRaises(ValueError):
            self.approve_demo(stale)
        fresh = self.call("stage", day=TUE)
        self.assertNotEqual(stale["confirmation"], fresh["confirmation"])
        self.assertIn("33.00", fresh["note"]["data"][0])
        with self.assertRaises(ValueError):
            self.approve_demo(stale)
        self.assertEqual(vault.load_records(self.db), {})

    def test_correction_preserves_approved_sources_and_reason_across_reopen(self):
        self.apply(edit("record", "a", value="31.20"), edit("confirm", "a", done=True))
        first = self.call("stage", day=TUE)
        self.approve_demo(first)
        self.apply(edit("record", "a", WED, value="33.00"))
        self.reopen()
        previous = planner.state(self.db)["archives"][0]
        self.assertEqual(previous["record"], first["note"])
        self.assertEqual(previous["sources"], first["sources"])
        with self.assertRaises(ValueError):
            self.call("stage", day=TUE)
        reason = "Corrected the transcribed reading for Object A."
        revised = self.call("stage", day=TUE, reason=reason)
        self.assertEqual(revised["before"], first["note"])
        self.assertIn("33.00", revised["note"]["data"][0])
        self.assertEqual(self.call("note", day=WED)["note"]["data"], [])
        self.approve_demo(revised)
        self.reopen()
        latest, original = planner.state(self.db)["archives"]
        self.assertEqual(original, previous)
        self.assertEqual(latest["reason"], reason)
        self.assertEqual(latest["sources"], revised["sources"])
        self.assertEqual(latest["record"], revised["note"])
        old, new = journal.history(self.db, first["note"]["id"])
        self.assertEqual(old["after"], new["before"])
        self.assertEqual((new["after"], new["reason"]), (latest["record"], reason))

    def test_moved_work_and_late_confirmation_have_distinct_dates(self):
        self.apply(edit("record", "c", value="12.50"), edit("move", "c", WED),
                   edit("confirm", "c", WED, done=True), edit("confirm", "b", WED, done=True))
        tue = self.call("note", day=TUE)["note"]
        wed = self.call("note", day=WED)["note"]
        self.assertEqual(tue["completed"], [])
        self.assertIn("12.50", tue["data"][0])
        self.assertIn("Object B", " ".join(tue["pending"]))
        self.assertNotIn("Object C", " ".join(tue["pending"]))
        for day in (tue, wed):
            self.assertEqual(len(day["plan"]), 1)
            self.assertIn("Object C", day["plan"][0])
            self.assertIn(f"originally {TUE}, now {WED}", day["plan"][0])
        self.assertEqual(wed["data"], [])
        self.assertEqual(len(wed["completed"]), 2)
        on_time = next(s for s in wed["completed"] if "Object C" in s)
        self.assertIn("plan v2", on_time)
        self.assertIn(f"entry dated {TUE}", on_time)
        late = next(s for s in wed["completed"] if "Object B" in s)
        self.assertIn("plan v1", late)
        self.assertIn(f"Scheduled for {TUE}", late)

    def test_apply_commits_one_revision_and_snapshots_each_step(self):
        initial = planner.state(self.db)["plans"][0]
        self.apply(edit("record", "a", value="24.80"), edit("confirm", "a", done=True),
                   edit("move", "c", WED))
        self.reopen()
        plan = planner.state(self.db)["plans"][0]
        self.assertEqual(plan["revision"], initial["revision"] + 1)
        a, b, c = plan["items"][0]["rows"]
        self.assertEqual((a["value"], a["doneDay"], c["day"]), ("24.80", TUE, WED))
        self.assertEqual(b, initial["items"][0]["rows"][1])
        batch = self.call("history", id="p1")["history"][0]
        reading, confirmation, move = batch["edits"]
        self.assertEqual(reading["after"], confirmation["before"])
        self.assertIsNone(reading["after"]["doneDay"])
        self.assertEqual(confirmation["after"], a)
        self.assertEqual(move["after"], c)

    def test_later_facts_do_not_leak_into_prior_day_preview(self):
        self.apply(edit("move", "c", WED))
        previous = self.call("stage", day=TUE)
        self.apply(edit("record", "c", WED, value="19.00"), edit("confirm", "c", WED, done=True))
        self.assertEqual(self.call("note", day=TUE)["sources"], previous["sources"])
        self.approve_demo(previous)
        source = planner.state(self.db)["archives"][0]["sources"][0]["rows"][-1]
        self.assertIsNone(source["doneDay"])
        self.assertEqual(source["value"], "")

    def test_invalid_tail_rolls_back_all_edits_and_keeps_preview_valid(self):
        preview = self.call("stage", day=TUE)
        before = planner.state(self.db)["plans"]
        history = self.call("history", id="p1")
        with self.assertRaises(ValueError):
            self.apply(edit("record", "b", value="31.20"), edit("confirm", "b", done=True),
                       edit("move", "b", WED))
        self.reopen()
        self.assertEqual(planner.state(self.db)["plans"], before)
        self.assertEqual(self.call("history", id="p1"), history)
        self.assertEqual(journal.preview(self.root, self.db, preview["draft"])["confirmation"],
                         preview["confirmation"])


if __name__ == "__main__":
    unittest.main()
