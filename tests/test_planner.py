"""Planner actions against a new, disposable demo notebook per test."""
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import planner
import vault


TUE, WED = "2026-12-15", "2026-12-16"


def sample_plan():
    return {
        "id": "p1", "title": "Shared measurements",
        "subjects": [{"id": key, "name": "Object " + key.upper(), "source": f"Card {n}"}
                     for n, key in enumerate("abc", 1)],
        "items": [{
            "id": "m1", "template": "reading", "title": "Measurements", "notes": "",
            "rows": [{"subject": key, "day": TUE, "repeat": key == "c"} for key in "abc"],
        }],
    }


class PlannerTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "Demo notes"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)

    def reopen(self):
        self.db.close()
        self.db = vault.connect(self.root)
        self.addCleanup(self.db.close)

    def plan(self):
        plans = planner.state(self.db)["plans"]
        self.assertEqual(len(plans), 1)
        return plans[0]

    def rows(self):
        return {r["subject"]: r for r in self.plan()["items"][0]["rows"]}

    def send(self, body):
        planner.handle(self.root, self.db, deepcopy(body))

    def publish(self):
        self.send(dict(action="publish", plan=sample_plan(), rev=0, op=uuid4().hex))

    def edit(self, action, subject, day=TUE, **fields):
        return dict(action=action, subject=subject, day=day, id="p1", item="m1",
                    rev=self.plan()["revision"], op=uuid4().hex, **fields)

    def test_draft_reopens_and_publication_freezes_the_original(self):
        self.assertEqual(planner.state(self.db)["plans"], [])
        plan = sample_plan()
        self.send(dict(action="save", plan=plan, rev=0, op=uuid4().hex))
        self.reopen()
        draft = self.plan()
        self.assertEqual(draft["status"], "draft")
        self.assertEqual(draft["subjects"], plan["subjects"])
        with self.assertRaises(ValueError):
            self.send(self.edit("confirm", "a", done=True))
        plan["items"][0]["rows"][2]["day"] = WED
        self.send(dict(action="publish", plan=plan, rev=draft["revision"], op=uuid4().hex))
        self.reopen()
        active = self.plan()
        self.assertEqual(active["status"], "active")
        self.assertGreater(active["revision"], draft["revision"])
        c = self.rows()["c"]
        self.assertTrue(c["repeat"])
        self.assertEqual((c["originalDay"], c["day"], c["version"]), (WED, WED, 1))
        self.assertEqual((c["value"], c["valueDay"], c["doneDay"], c["adopted"]),
                         ("", None, None, None))
        with self.assertRaises(ValueError):
            self.send(dict(action="save", plan=sample_plan(), rev=active["revision"], op=uuid4().hex))
        self.assertEqual(self.plan(), active)

    def test_replaying_a_committed_request_survives_reopen(self):
        publish = dict(action="publish", plan=sample_plan(), rev=0, op=uuid4().hex)
        self.send(publish)
        published = self.plan()
        self.send(publish)
        self.assertEqual(self.plan(), published)
        first = self.edit("record", "b", value="31.20")
        self.send(first)
        self.send(self.edit("record", "b", value="33.00"))
        corrected = self.plan()
        self.reopen()
        self.send(first)
        self.assertEqual(self.plan(), corrected)
        self.assertEqual(self.rows()["b"]["value"], "33.00")
        with self.assertRaises(planner.Conflict):
            self.send(dict(first, rev=corrected["revision"], value="3.30"))
        history = planner.handle(self.root, self.db, dict(action="history", id="p1"))["history"]
        self.assertEqual(len(history), 3)
        change = next(h for h in history if h["revision"] == corrected["revision"])
        self.assertEqual((change["before"]["value"], change["after"]["value"]), ("31.20", "33.00"))

    def test_shared_title_and_same_name_do_not_merge_rows(self):
        plan = sample_plan()
        plan["subjects"][1]["name"] = plan["subjects"][0]["name"]
        plan["items"].append(dict(deepcopy(plan["items"][0]), id="m2"))
        self.send(dict(action="publish", plan=plan, rev=0, op=uuid4().hex))
        before = self.plan()
        self.send(self.edit("record", "b", value="31.20"))
        after = self.plan()
        self.assertEqual(after["subjects"], before["subjects"])
        self.assertEqual(after["items"][1], before["items"][1])
        self.assertEqual(self.rows()["a"]["value"], "")
        self.assertEqual(self.rows()["b"]["value"], "31.20")

    def test_reading_and_confirmation_change_independently(self):
        self.publish()
        self.send(self.edit("record", "b", value="31.20"))
        b = self.rows()["b"]
        self.assertEqual((b["value"], b["valueDay"], b["doneDay"]), ("31.20", TUE, None))
        self.send(self.edit("confirm", "b", done=True))
        self.send(self.edit("record", "b", value="0.00"))
        b = self.rows()["b"]
        self.assertEqual((b["value"], b["doneDay"], b["adopted"]), ("0.00", TUE, 1))
        self.send(self.edit("confirm", "b", done=False))
        self.reopen()
        b = self.rows()["b"]
        self.assertEqual((b["value"], b["valueDay"], b["doneDay"], b["adopted"]),
                         ("0.00", TUE, None, None))

    def test_move_changes_only_one_scope_and_preserves_reading_date(self):
        self.publish()
        self.send(self.edit("confirm", "a", done=True))
        self.send(self.edit("record", "c", value="12.50"))
        before = self.rows()
        self.send(self.edit("move", "c", WED))
        self.send(self.edit("confirm", "c", WED, done=True))
        self.reopen()
        rows = self.rows()
        for key in "ab":
            self.assertEqual(rows[key], before[key])
        c = rows["c"]
        self.assertEqual((c["originalDay"], c["day"], c["version"]), (TUE, WED, 2))
        self.assertEqual((c["value"], c["valueDay"]), ("12.50", TUE))
        self.assertEqual((c["doneDay"], c["adopted"]), (WED, 2))
        with self.assertRaises(ValueError):
            self.send(self.edit("move", "a", WED))
        self.assertEqual(self.rows(), rows)

    def test_unscheduling_does_not_clip_the_original_date(self):
        self.publish()
        self.send(self.edit("move", "c", None))
        c = self.rows()["c"]
        self.assertEqual((c["day"], c["originalDay"], c["doneDay"]), (None, TUE, None))

    def test_conflicting_write_does_not_overwrite_newer_input(self):
        self.publish()
        stale = self.edit("record", "a", value="99")
        self.send(self.edit("record", "a", value="10.0"))
        current = self.plan()
        with self.assertRaises(planner.Conflict):
            self.send(stale)
        self.assertEqual(self.plan(), current)

    def test_publish_rejects_ambiguous_or_missing_links_and_ignores_copied_results(self):
        plan = sample_plan()
        for invalid in ("a", "missing"):
            with self.subTest(subject=invalid):
                broken = deepcopy(plan)
                broken["items"][0]["rows"].append(dict(subject=invalid, day=WED, repeat=False))
                with self.assertRaises(ValueError):
                    self.send(dict(action="publish", plan=broken, rev=0, op=uuid4().hex))
                self.assertEqual(planner.state(self.db)["plans"], [])
        plan["items"][0]["rows"][0].update(value="25", valueDay=TUE, doneDay=TUE, adopted=4)
        self.send(dict(action="publish", plan=plan, rev=0, op=uuid4().hex))
        a = self.rows()["a"]
        self.assertEqual((a["value"], a["valueDay"], a["doneDay"], a["adopted"]),
                         ("", None, None, None))

    def test_invalid_edits_rollback_and_leave_the_revision_usable(self):
        self.publish()
        self.send(self.edit("record", "b", value="31.20"))
        before = self.plan()
        for bad in (self.edit("record", "b", value="31oops"),
                    self.edit("move", "b", "2026-02-29"),
                    self.edit("record", "unknown", value="22")):
            with self.subTest(action=bad):
                with self.assertRaises(ValueError):
                    self.send(bad)
                self.assertEqual(self.plan(), before)
        self.send(self.edit("record", "b", value="32.00"))
        self.reopen()
        self.assertEqual(self.rows()["b"]["value"], "32.00")


if __name__ == "__main__":
    unittest.main()
