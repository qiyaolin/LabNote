"""Linked worksheet references in a fresh, disposable demo notebook per test."""
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_planner import TUE, WED, sample_plan
import planner
import vault


def linked_plan(review_day=TUE):
    plan = sample_plan()
    plan["items"].append({
        "id": "m2", "template": "check", "title": "Review", "notes": "Check {subjects}",
        "link": "m1", "autoInclude": False,
        "rows": [dict(subject=key, day=review_day, repeat=False) for key in "abc"],
    })
    return plan


class PlannerLinkTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "Linked sheets"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        planner.initialize(self.db)

    def call(self, action, **fields):
        return planner.handle(self.root, self.db, dict(action=action, **fields))

    def publish(self, plan):
        self.call("publish", plan=plan, rev=0, op=uuid4().hex)

    def edit(self, action, item, subject, day=TUE, **fields):
        rev = planner.state(self.db)["plans"][0]["revision"]
        self.call(action, item=item, subject=subject, id="p1", day=day,
                  rev=rev, op=uuid4().hex, **fields)

    def rows(self, result, item="m2"):
        sheet = next(s for s in result["sources"] if s["id"] == item)
        rows = {r["subject"]["id"]: r for r in sheet["rows"]}
        self.assertEqual(len(rows), len(sheet["rows"]))
        return rows

    def test_unknown_self_and_cyclic_links_rejected_at_publication(self):
        for case in ("missing", "self", "cycle"):
            with self.subTest(case=case):
                plan = linked_plan()
                plan["id"] = case
                source, target = plan["items"]
                if case == "cycle":
                    source["link"] = "m2"
                else:
                    target["link"] = "m2" if case == "self" else "absent"
                with self.assertRaises(ValueError):
                    self.publish(plan)
                self.assertNotIn(case, [p["id"] for p in planner.state(self.db)["plans"]])

    def test_both_sheets_must_have_the_same_subject_ids(self):
        for case in ("omitted", "extra", "substituted"):
            with self.subTest(case=case):
                plan = linked_plan()
                plan["id"] = case
                source, target = plan["items"]
                if case != "omitted":
                    source["rows"].pop()
                if case != "extra":
                    target["rows"].pop(0)
                with self.assertRaises(ValueError):
                    self.publish(plan)
                self.assertNotIn(case, [p["id"] for p in planner.state(self.db)["plans"]])

    def test_names_and_row_order_do_not_determine_references(self):
        plan = linked_plan()
        plan["subjects"][1]["name"] = plan["subjects"][0]["name"]
        plan["items"][1]["rows"].reverse()
        self.publish(plan)
        self.edit("record", "m1", "a", value="0.00")
        self.edit("record", "m1", "b", value="31.20")
        rows = self.rows(self.call("note", day=TUE))
        self.assertEqual(set(rows), set("abc"))
        for key, value in (("a", "0.00"), ("b", "31.20"), ("c", "")):
            ref = rows[key]["reference"]
            self.assertEqual((ref["item"], ref["title"], ref["subject"]), ("m1", "Measurements", key))
            self.assertEqual((ref["value"], ref["valueDay"], ref["unit"]),
                             (value, TUE if value else None, "ng/µL"))
            self.assertEqual(rows[key]["value"], "")
            self.assertIsNone(rows[key]["doneDay"])

    def test_local_observations_and_completion_are_not_shared(self):
        self.publish(linked_plan())
        self.edit("record", "m1", "b", value="31.20")
        self.edit("confirm", "m1", "b", done=True)
        self.edit("record", "m2", "b", value="Original file located.")
        self.edit("confirm", "m2", "a", done=True)
        result = self.call("note", day=TUE)
        source, target = self.rows(result, "m1"), self.rows(result)
        self.assertEqual(source["b"]["value"], "31.20")
        self.assertEqual(target["b"]["reference"]["value"], "31.20")
        self.assertEqual(target["b"]["value"], "Original file located.")
        self.assertEqual([source[k]["doneDay"] for k in "abc"], [None, TUE, None])
        self.assertEqual([target[k]["doneDay"] for k in "abc"], [TUE, None, None])

    def test_moving_only_the_review_keeps_the_source_date(self):
        self.publish(linked_plan())
        self.edit("record", "m1", "c", value="12.50")
        self.edit("move", "m2", "c", WED)
        tue, wed = self.call("note", day=TUE), self.call("note", day=WED)
        self.assertEqual(self.rows(tue, "m1")["c"]["day"], TUE)
        self.assertEqual([s["id"] for s in wed["sources"]], ["m2"])
        target = self.rows(wed)
        self.assertEqual(set(target), {"c"})
        ref = target["c"]["reference"]
        self.assertEqual((ref["value"], ref["valueDay"]), ("12.50", TUE))
        self.assertEqual((target["c"]["day"], target["c"]["originalDay"]), (WED, TUE))
        self.assertIsNone(target["c"]["doneDay"])

    def test_future_source_value_is_not_visible_in_an_earlier_review(self):
        plan = linked_plan()
        for row in plan["items"][0]["rows"]:
            row["day"] = WED
        self.publish(plan)
        self.edit("record", "m1", "a", WED, value="24.80")
        result = self.call("note", day=TUE)
        self.assertEqual([s["id"] for s in result["sources"]], ["m2"])
        ref = self.rows(result)["a"]["reference"]
        self.assertEqual((ref["value"], ref["valueDay"]), ("", None))
        self.assertNotIn("24.80", str(result["note"]))

    def test_change_to_earlier_source_invalidates_dependent_preview(self):
        self.publish(linked_plan(WED))
        self.edit("record", "m1", "b", value="31.20")
        preview = self.call("stage", day=WED)
        self.assertEqual([s["id"] for s in preview["sources"]], ["m2"])
        self.edit("record", "m1", "b", value="33.00")
        with self.assertRaises(ValueError):
            self.call("approve", draft=preview["draft"], confirmation=preview["confirmation"])
        self.assertEqual(vault.load_records(self.db), {})
        fresh = self.call("stage", day=WED)
        self.assertNotEqual(preview["confirmation"], fresh["confirmation"])
        self.assertEqual(self.rows(fresh)["b"]["reference"]["value"], "33.00")

    def test_unrelated_same_title_worksheet_cannot_change_the_linked_value(self):
        plan = linked_plan(WED)
        plan["items"].append(dict(deepcopy(plan["items"][0]), id="m3"))
        self.publish(plan)
        self.edit("record", "m1", "b", value="31.20")
        preview = self.call("stage", day=WED)
        self.edit("record", "m3", "b", value="18.90")
        self.edit("record", "m3", "c", value="0.50")
        current = self.call("note", day=WED)
        self.assertEqual(current["sources"], preview["sources"])
        rows = self.rows(current)
        self.assertEqual(rows["b"]["reference"]["value"], "31.20")
        self.assertEqual(rows["c"]["reference"]["value"], "")

    def test_archive_preserves_the_reviewed_reference_after_correction_and_reopen(self):
        self.publish(linked_plan(WED))
        self.edit("record", "m1", "a", value="24.80")
        self.edit("record", "m2", "a", WED, value="Checked the label.")
        preview = self.call("stage", day=WED)
        self.assertEqual(self.db.execute("SELECT value FROM config WHERE key='demo'").fetchone()[0], "1")
        self.call("approve", draft=preview["draft"], confirmation=preview["confirmation"])
        self.edit("record", "m1", "a", value="25.10")
        self.db.close()
        self.db = vault.connect(self.root)
        self.addCleanup(self.db.close)
        archive, = planner.state(self.db)["archives"]
        self.assertEqual(archive["sources"], preview["sources"])
        frozen = self.rows(archive)["a"]
        live = self.rows(self.call("note", day=WED))["a"]
        self.assertEqual(frozen["reference"]["value"], "24.80")
        self.assertEqual(live["reference"]["value"], "25.10")
        self.assertEqual(live["value"], frozen["value"])
        self.assertEqual(live["value"], "Checked the label.")
        self.assertIsNone(live["doneDay"])


if __name__ == "__main__":
    unittest.main()
