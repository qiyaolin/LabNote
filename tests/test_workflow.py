"""Every CLI call reopens a disposable notebook, like a new conversation."""
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CMD = [sys.executable, str(ROOT / "scripts" / "labnote.py")]
DATE = "2026-12-14"


def record(key="D", kind="daily", **fields):
    return dict(id=key, date=DATE, kind=kind, title="Record " + key, **fields)


def registered(candidate="C1", external="BN-001"):
    return dict(id=candidate, status="filed", sequence_status="confirmed", benchling_id=external)


class Workflow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "Private notes 私人"
        self.call("init", "--confirm")

    def call(self, *args, body="", fails=False):
        if not isinstance(body, str):
            body = json.dumps(body)
        out = subprocess.run([*CMD, "--home", str(self.root), *args], input=body,
                             text=True, encoding="utf-8", capture_output=True)
        if fails:
            self.assertNotEqual(out.returncode, 0, out.stdout)
            self.assertNotIn("Traceback", out.stderr)
            return json.loads(out.stderr)["error"]
        self.assertEqual(out.returncode, 0, out.stderr)
        result = json.loads(out.stdout)
        if isinstance(result, dict):
            self.assertNotIn("warning", result)
        return result

    def save(self, proposal):
        draft = self.call("jot", body="待复核笔记")["draft"]
        code = self.call("stage", draft, body=proposal)["confirmation"]
        return self.call("approve", draft, "--confirm", code)

    def test_attempt_date_navigation_and_preview_after_date_change(self):
        attempt = dict(id="T1", date=DATE, label="First record", status="archived")
        self.save({"records": [record("A", "construct", attempts=[attempt]) | {"date":"2026-12-10"}]})
        draft = self.call("jot", body="Daily entry")["draft"]
        preview = self.call("stage", draft, body={"records": [
            record("D1"), record("D2") | {"date":"2026-12-15"}]})
        self.assertEqual(preview["related_records"], ["A"])
        self.call("approve", draft, "--confirm", preview["confirmation"])
        self.assertEqual(self.call("today", "--date", DATE)["construct_attempts"][0]["attempt"], attempt)
        change = self.call("jot", body="Correct date")["draft"]
        preview = self.call("stage", change, body={"patches": {
            "A": {"attempts": [dict(attempt, date="2026-12-15")]}}, "reason":"Corrected date"})
        self.assertEqual(preview["related_records"], ["D1", "D2"])
        self.call("approve", change, "--confirm", preview["confirmation"])
        self.assertEqual(self.call("today", "--date", DATE)["construct_attempts"], [])
        self.assertEqual(self.call("today", "--date", "2026-12-15")["construct_attempts"][0]["construct_id"], "A")
        self.assertNotIn("D2", self.call("get", "A")["references"])

    def test_exact_external_lookup_is_scoped_to_the_candidate(self):
        self.root = self.base / "demo archive"
        self.call("demo", "--date", DATE)
        result = self.call("get", "--benchling", "DEMO-017")
        self.assertEqual(result["construct_id"], "CT-A")
        self.assertEqual(result["candidate"]["id"], "A-02")
        self.assertEqual(result["attempt"]["id"], "T03")
        self.assertEqual(result["attempt"]["design_id"], "COR-V2")
        self.assertEqual([(u["id"], u["position"]) for u in result["referenced_by"]],
                         [("INDEX-03", "Row 1")])
        self.assertNotIn("A-01", json.dumps(result))
        for key in ("demo-017", "DEMO-01", "1", "CT-A"):
            self.assertIn("Unknown local Benchling ID", self.call("get", "--benchling", key, fails=True))

    def test_protocol_template_draft_is_distinct_and_private_until_approval(self):
        title = "Generic Index"
        draft = self.call("jot", "--protocol-template", title, body="Private source text")["draft"]
        other = self.call("jot", "--title", title, body="Ordinary private note")["draft"]
        for flag, value in (("--title", title), ("--draft", other)):
            result = subprocess.run([*CMD, "--home", str(self.root), "jot", "--protocol-template",
                                     title, flag, value], input="Conflicting options",
                                    text=True, capture_output=True)
            self.assertEqual(result.returncode, 2, result.stderr)

        def check_drafts(command, staged):
            drafts = {d["id"]: d for d in self.call(command)["drafts"]}
            self.assertEqual(drafts[draft]["title"], title)
            self.assertEqual(drafts[draft]["kind"], "protocol-template")
            self.assertEqual(drafts[draft]["staged"], staged)
            self.assertNotEqual(drafts[other].get("kind"), "protocol-template")

        check_drafts("list", False)
        self.call("jot", "--draft", draft, body="Private revision text")
        self.assertEqual([n["text"] for n in self.call("get", draft)["notes"]],
                         ["Private source text", "Private revision text"])
        check_drafts("today", False)
        template = dict(id="INDEX-V1", date=DATE, kind="protocol", title=title,
                        family=title, version=1, status="template", notes="Index edition one")
        preview = self.call("stage", draft, body={"records": [template]})
        self.assertEqual(self.call("preview", draft), preview)
        check_drafts("list", True)
        dashboard = self.root / "dashboard/index.html"
        html = dashboard.read_text(encoding="utf-8")
        for private in ("Private source text", "Private revision text", "Ordinary private note",
                        "Index edition one"):
            self.assertNotIn(private, html)
        self.call("approve", draft, "--confirm", preview["confirmation"])
        self.assertEqual([d["id"] for d in self.call("today")["drafts"]], [other])
        published = dashboard.read_text(encoding="utf-8")
        self.assertIn("Index edition one", published)
        self.assertNotIn("Private source text", published)
        self.assertNotIn("Private revision text", published)

    def test_template_outline_history_and_version_pinning(self):
        first = record("INDEX-1", "protocol", family="Index", version=1, status="template")
        self.save({"records": [first]})
        draft = self.call("jot", "--protocol-template", "Guide", body="Private source notes")["draft"]
        other = self.call("jot", "--title", "Guide", body="A separate plan")["draft"]
        section = dict(type="section", title="Sources", scope="One per file", description="File label")
        module = dict(type="module", title="Index", scope="Shared", description="File references")
        rows = [section, dict(module, protocol_id="INDEX-1"), module]
        self.call("outline", other, "--revision", "1", body=rows, fails=True)
        self.call("outline", draft, "--revision", "1", body=[dict(module, protocol_id="UNKNOWN")], fails=True)
        changed = self.call("outline", draft, "--revision", "1", body=rows)
        self.assertEqual(changed["revision"], 2)
        self.call("outline", draft, "--revision", "1", body=[module], fails=True)
        self.call("jot", "--draft", draft, body="Unpublished remarks")
        self.save({"records": [dict(first, id="INDEX-2", version=2)]})
        index = {d["id"]: d for d in self.call("list")["drafts"]}
        self.assertEqual(index[draft]["outline"], rows)
        self.assertNotIn("outline", index[other])
        guide = record("GUIDE", "protocol", family="Guide", version=1, status="template")
        preview = self.call("stage", draft, body={"records": [guide]})
        self.assertEqual(preview["changes"][0]["after"]["outline"], rows)
        self.assertEqual(preview["related_records"], ["INDEX-1"])
        revision = self.call("get", draft)["revision"]
        revised = [dict(section, description="Original file label"), *rows[1:]]
        self.call("outline", draft, "--revision", str(revision), body=revised)
        self.call("preview", draft, fails=True)
        self.assertEqual(self.call("get", draft)["notes"][1]["outline"], rows)
        self.call("stage", draft, body={"records": [dict(guide, outline=rows)]}, fails=True)
        current = self.call("stage", draft, body={"records": [guide]})
        self.assertEqual(self.call("preview", draft), current)
        self.call("approve", draft, "--confirm", current["confirmation"])
        self.assertEqual(self.call("get", "GUIDE")["record"]["outline"], revised)
        self.assertEqual(self.call("get", "INDEX-1")["referenced_by"], ["GUIDE"])
        self.assertEqual(self.call("get", "INDEX-2")["referenced_by"], [])
        self.assertIn("INDEX-1.md", (self.root / "protocols/GUIDE.md").read_text(encoding="utf-8"))
        html = (self.root / "dashboard/index.html").read_text(encoding="utf-8")
        self.assertNotIn("Private source notes", html)
        self.assertNotIn("Unpublished remarks", html)

    def test_questions_and_included_notes(self):
        a = self.call("jot", "--question", "Which repeat?", body="今天拍完了")["draft"]
        b = self.call("jot", body="原话不公开")["draft"]
        p = {"records": [record(completed=["Captured images."])], "include": [b]}
        self.assertIn("questions", self.call("stage", a, body=p, fails=True))
        self.call("resolve", a, body="R02")
        token = self.call("stage", a, body=p)["confirmation"]
        self.assertEqual(self.call("list")["records"], [])
        self.assertEqual(len(self.call("today")["drafts"]), 2)
        self.assertNotIn("原话不公开", (self.root / "dashboard/index.html").read_text(encoding="utf-8"))
        self.call("approve", a, "--confirm", "stale", fails=True)
        self.call("jot", "--draft", b, body="还有一条")
        self.call("approve", a, "--confirm", token, fails=True)
        second = self.call("stage", a, body=p)
        self.assertNotEqual(second["confirmation"], token)
        self.assertEqual(second, self.call("preview", a))
        response = self.call("approve", a, "--confirm", second["confirmation"])
        self.assertEqual(response["approved"], ["D"])
        self.assertEqual(self.call("list")["drafts"], [])
        self.assertEqual(self.call("get", b)["archived_by"], a)
        self.assertEqual(self.call("get", a)["notes"][0]["text"], "今天拍完了")
        self.call("approve", a, "--confirm", second["confirmation"], fails=True)
        self.assertIn("Captured images.", (self.root / f"daily/{DATE}.md").read_text(encoding="utf-8"))

    def test_stale_confirmation_and_corrected_day(self):
        self.save({"records": [
            record(),
            dict(record("DEST", "task", status="done"), date="2026-12-12"),
            dict(record("OTHER", "task", status="done"), date="2026-12-13"),
        ]})
        draft = self.call("jot", body="改正")["draft"]
        patch = {"patches": {"D": {"date": "2026-12-12", "completed": ["Filed."]}}}
        self.call("stage", draft, body=patch, fails=True)
        patch["reason"] = "Corrected diary date"
        token = self.call("stage", draft, body=patch)["confirmation"]
        self.save({"records": [record("T", "task", status="done")]})
        self.call("approve", draft, "--confirm", token, fails=True)
        current = self.call("stage", draft, body=patch)
        self.assertEqual(current["related_records"], ["DEST", "T"])
        receipt = self.call("approve", draft, "--confirm", current["confirmation"])
        with sqlite3.connect(receipt["backup"]) as old:
            self.assertEqual(json.loads(old.execute("SELECT body FROM records WHERE id='D'").fetchone()[0])["date"], DATE)
        old.close()
        self.assertIn("2026-12-12.md", (self.root / f"daily/{DATE}.md").read_text(encoding="utf-8"))
        self.assertIn("Filed.", (self.root / "daily/2026-12-12.md").read_text(encoding="utf-8"))
        self.assertNotIn(f"../daily/{DATE}.md", (self.root / "experiments/T.md").read_text(encoding="utf-8"))
        self.assertIn("../daily/2026-12-12.md", (self.root / "experiments/DEST.md").read_text(encoding="utf-8"))
        history = self.call("history", "D")
        self.assertEqual(history[1]["before"], history[0]["after"])
        self.assertEqual(history[1]["reason"], patch["reason"])

    def test_daily_preview_limits_implicit_links_to_affected_records(self):
        self.save({"records": [record("A", "task", status="done"), record("B", "task", status="done")]})
        draft = self.call("jot", body="New day entry")["draft"]
        preview = self.call("stage", draft, body={"records": [record()]})
        self.assertEqual(preview["related_records"], ["A", "B"])
        self.call("approve", draft, "--confirm", preview["confirmation"])

        draft = self.call("jot", body="Clarify wording")["draft"]
        for key, related in [("D", []), ("A", ["D"])]:
            with self.subTest(key=key):
                patch = {"patches": {key: {"notes": "Filed."}}, "reason": "Clarify wording"}
                self.assertEqual(self.call("stage", draft, body=patch)["related_records"], related)

    def test_benchling_links_in_new_records_and_patches(self):
        sample = dict(position="1", sample="Index card", benchling_id="BN-001")
        text_only = dict(position="2", sample="BN-001")
        proposal = {"records": [
            record("R", "run", assay="Other", samples=[sample, text_only]),
            record("A", "construct", candidates=[registered()]),
        ]}
        draft = self.call("jot", body="Index cards")["draft"]
        preview = self.call("stage", draft, body=proposal)
        resolved = [dict(sample, construct_id="A"), text_only]
        self.assertEqual(preview["changes"][0]["after"]["samples"], resolved)
        self.assertEqual(self.call("get", draft)["proposal"]["change"], proposal)
        self.assertEqual(self.call("preview", draft), preview)
        self.call("approve", draft, "--confirm", preview["confirmation"])
        self.assertEqual(self.call("get", "A")["referenced_by"], ["R"])

        draft = self.call("jot", body="Update caption")["draft"]
        patch = {"patches": {"R": {"samples": [sample, text_only]}}, "reason": "Caption"}
        self.assertIn("No changes", self.call("stage", draft, body=patch, fails=True))
        sample["sample"] = "Revised caption"
        preview = self.call("stage", draft, body=patch)
        self.assertEqual(preview["related_records"], ["A"])
        self.assertEqual(preview["changes"][0]["before"]["samples"], resolved)
        self.assertEqual(self.call("get", draft)["proposal"]["change"], patch)
        self.call("approve", draft, "--confirm", preview["confirmation"])
        self.assertEqual(self.call("get", "R")["record"]["samples"], [dict(sample, construct_id="A"), text_only])

    def test_benchling_rejects_ambiguous_malformed_and_conflicting_inputs(self):
        self.save({"records": [record("A", "construct", candidates=[registered()]),
                               record("B", "construct")]})
        draft = self.call("jot", body="Check record IDs")["draft"]
        sample = dict(position="1", sample="Card", benchling_id="BN-001")
        for fields in [dict(benchling_id="bn-001"), dict(construct_id="B"), dict(construct_id=""),
                       dict(benchling_id=[]), dict(benchling_id=None)]:
            with self.subTest(fields=fields):
                run = record("R", "run", assay="Other", samples=[sample | fields])
                self.call("stage", draft, body={"records": [run]}, fails=True)
        for bad in [record("R", "run", assay="Other", samples=[None]),
                    record("C", "construct", candidates=["bad"]),
                    record("C", "construct", candidates=[registered()])]:
            with self.subTest(record=bad):
                self.call("stage", draft, body={"records": [bad]}, fails=True)

    def test_benchling_owner_is_stable_across_revisions(self):
        sample = dict(position="1", sample="Card", benchling_id="BN-001", construct_id="A")
        unused = registered("C2", "BN-002")
        self.save({"records": [record("A", "construct", candidates=[registered(), unused]),
                               record("B", "construct"),
                               record("R", "run", assay="Other", samples=[sample])]})
        draft = self.call("jot", body="Correct registry entry")["draft"]
        for patches in [
            {"A": {"candidates": [registered("C3"), unused]}},
            {"A": {"candidates": [unused]}, "B": {"candidates": [registered()]},
             "R": {"samples": [dict(sample, construct_id="B")]}},
            {"A": {"candidates": [registered()]}, "B": {"candidates": [unused]}},
        ]:
            with self.subTest(patches=patches):
                error = self.call("stage", draft, body={"patches": patches, "reason": "Reassign"}, fails=True)
                self.assertIn("reassign", error.lower())

        corrected = dict(position="1", sample="Card", benchling_id="BN-003")
        changes = {"R": {"samples": [corrected]},
                   "A": {"candidates": [registered("C1", "BN-003"), unused]}}
        preview = self.call("stage", draft, body={"patches": changes, "reason": "Correct ID"})
        self.assertEqual(self.call("preview", draft), preview)
        self.call("approve", draft, "--confirm", preview["confirmation"])
        self.assertEqual(self.call("get", "R")["record"]["samples"], [dict(corrected, construct_id="A")])
        self.save({"patches": {"B": {"candidates": [registered()]}}, "reason": "Assign corrected ID"})
        self.assertEqual(self.call("get", "B")["referenced_by"], [])

    def test_ingest_and_keep_old_version(self):
        source = self.base / "sample.txt"
        source.write_text("Label review", encoding="utf-8")
        origin = self.call("ingest", str(source))
        draft = origin["draft"]
        ref = {k: origin["source"][k] for k in ("source", "sha256")}
        p = record("P", "protocol", family="Index", version=1, steps=["Label review"], **ref)
        r = record("R", "run", assay="Other", protocol_id="P", steps=[{"step": 1, "status": "done"}])
        proposal = {"records": [p, r]}
        self.call("stage", draft, body=proposal, fails=True)
        self.call("resolve", draft, body="Checked")
        self.call("stage", draft, body={"records": [record()]}, fails=True)
        code = self.call("stage", draft, body=proposal)["confirmation"]
        original = self.root / ref["source"]
        original.write_bytes(b"modified")
        self.call("approve", draft, "--confirm", code, fails=True)
        original.write_bytes(source.read_bytes())
        self.call("approve", draft, "--confirm", code)
        another = self.call("jot", body="new")["draft"]
        self.call("stage", another, body={"patches": {"P": {"version": 2}}, "reason": "Update"}, fails=True)
        self.save({"records": [record("P2", "protocol", family="Index", version=2, steps=["Changed"])]})
        self.assertEqual(self.call("get", "R")["record"]["protocol_id"], "P")
        page = (self.root / "experiments/R.md").read_text(encoding="utf-8")
        self.assertIn("Label review", page)
        self.assertNotIn("Changed", page)

    def test_attachment_integrity_and_local_exports(self):
        source = self.base / "sample.csv"
        source.write_bytes(b"id,field")
        attachment = self.call("attach", str(source))
        path = self.root / attachment["source"]
        draft = self.call("jot", body="一个文件")["draft"]
        payload = {"records": [record(attachments=[attachment["source"]], notes="</script><b>&")]}
        token = self.call("stage", draft, body=payload)["confirmation"]
        path.write_bytes(b"replaced")
        self.call("approve", draft, "--confirm", token, fails=True)
        path.write_bytes(source.read_bytes())
        self.call("approve", draft, "--confirm", token)
        page = self.root / "dashboard/index.html"
        before = self.base / "before"
        page.parent.rename(before)
        self.call("export")
        self.assertNotIn("</script><b>&", page.read_text(encoding="utf-8"))
        for name in ("index.html", "annotation.html"):
            self.assertEqual((page.parent / name).read_bytes(), (before / name).read_bytes())
        self.assertNotIn("__WB_TIFF__", (page.parent / "annotation.html").read_text(encoding="utf-8"))

    def test_no_overwrite_and_no_repo_storage(self):
        self.call("init", "--confirm", fails=True)
        self.call("demo", fails=True)
        self.root = self.base / "checkout" / "private"
        (self.root.parent / ".git").mkdir(parents=True)
        self.call("init", "--confirm", fails=True)
        self.assertFalse(self.root.exists())

    def test_agenda_latest_observations_by_date_and_insertion(self):
        branch = record("C", "culture", batch="A", cell_line="Demo", event="start")
        first = record("OBS-Z", "observation", culture_id="C", morphology="See overview")
        second = record("OBS-A", "observation", culture_id="C", next_action="Check labels")
        tomorrow = "2026-12-15"
        self.save({"records": [
            dict(branch, date="2026-12-12"),
            dict(first, id="PRE", date="2026-12-11"),
            first,
            dict(first, id="FUTURE", date=tomorrow),
            dict(first, id="EARLIER", date="2026-12-13"),
        ]})
        self.save({"records": [second]})
        self.save({"patches": {"OBS-Z": {"notes": "Added a caption"}}, "reason": "Caption edit"})

        def current(when):
            return self.call("today", "--date", when)["active_cultures"][0]

        self.assertEqual(current("2026-12-12")["latest_observations"], [])
        self.assertIsNone(current("2026-12-12")["latest_observation"])
        self.assertEqual(current("2026-12-13")["latest_observation"]["id"], "EARLIER")
        today = current(DATE)
        self.assertEqual(today["latest_observations"], [dict(first, notes="Added a caption"), second])
        self.assertEqual(today["latest_observation"], second)
        self.assertEqual([o["id"] for o in current(tomorrow)["latest_observations"]], ["FUTURE"])
        self.assertEqual(current("2026-12-16")["latest_observation"]["date"], tomorrow)

    def test_agenda_only_active_branches_as_of_requested_date(self):
        parent = record("P", "culture", batch="A", cell_line="Demo", event="start")

        def child(key, event, **fields):
            return dict(parent, id=key, event=event, parent_id="P", date="2026-12-15", **fields)

        self.save({"records": [
            parent, record("OBS", "observation", culture_id="P", action="Reviewed"),
            record("R", "run", assay="Imaging"),
            child("FROZEN", "freeze"), child("CLOSED", "end"),
            child("MOVED", "transfer", run_id="R"), child("LIVE", "split"),
        ]})
        self.assertEqual(self.call("today", "--date", "2026-12-13")["active_cultures"], [])
        before = self.call("today", "--date", DATE)["active_cultures"]
        self.assertEqual([b["culture"]["id"] for b in before], ["P"])
        self.assertEqual(before[0]["latest_observation"]["id"], "OBS")
        after = self.call("today", "--date", "2026-12-15")["active_cultures"]
        self.assertEqual([b["culture"]["id"] for b in after], ["LIVE"])
        self.assertEqual(after[0]["latest_observations"], [])
        self.assertIsNone(after[0]["latest_observation"])

    def test_demo_agenda_includes_bench_work_and_scopes_the_file_hold(self):
        self.root = self.base / "example"
        self.call("demo", "--date", DATE)
        day = self.call("today", "--date", DATE)
        planned = [t for t in day["today"] if t["status"] == "planned"]
        shared = [t for t in planned if {"WB-08", "WB-09"}.intersection(t.get("links", []))]
        self.assertEqual(len(shared), 1)
        self.assertEqual(set(shared[0]["links"]), {"WB-08", "WB-09"})
        self.assertIn("loading", shared[0]["title"].lower())
        imaging, = [t for t in planned if "IMG-03" in t.get("links", [])]
        self.assertEqual((imaging["start"], imaging["end"]), ("10:00", "11:00"))
        self.assertIn("wells B03 and B04 on PL-02", imaging["title"])
        plate = self.call("get", "IMG-03")["record"]
        self.assertIn("Glass-bottom 96-well plate PL-02", plate["title"])
        self.assertNotIn("fields_of_view", plate)
        self.assertEqual([s["position"] for s in plate["samples"]], ["B01", "B02", "B03", "B04"])
        self.assertEqual([s["position"] for s in plate["samples"] if s.get("result")], ["B01", "B02"])
        # The unresolved F03 alias belongs to a different session.
        self.assertIn("F03", self.call("get", "IMG-02")["record"]["fields_of_view"])
        self.assertIn("Waiting on T-01", day["alerts"]["T-04"])
        for task in (shared[0], imaging):
            self.assertNotIn(task["id"], day["alerts"])
            self.assertIn(task["id"], day["daily"]["links"])
            for source in task["links"]:
                self.assertIn(task["id"], self.call("get", source)["referenced_by"])

    def test_demo_from_another_year(self):
        self.root = self.base / "example"
        seed = self.call("demo", "--date", "2027-01-01")
        self.assertEqual(len(self.call("list")["records"]), seed["records"])
        today = self.call("today", "--date", "2027-01-01")
        self.assertEqual(today["daily"]["id"], "DAY-02")
        self.assertEqual(self.call("today"), today)
        self.assertTrue(today["overdue"])
        self.assertTrue(today["upcoming"])
        self.assertIn("Waiting on T-01", today["alerts"]["T-04"])
        self.assertIn("Overlaps T-05", today["alerts"]["T-04"])
        reserve = next(b for b in today["active_cultures"] if b["culture"]["id"] == "C-A17T")
        self.assertEqual(reserve["latest_observation"]["id"], "OBS-01")
        design = (self.root / "experiments/DS-01.md").read_text(encoding="utf-8")
        self.assertIn("../experiments/T-04.md", design)
        self.assertIn("CT-B", self.call("get", "GEL-01")["referenced_by"])
        self.assertEqual(self.call("get", "CT-A")["record"]["attempts"][-1]["date"], "2027-01-01")
        self.assertTrue((self.root / "attachments/demo-gel.svg").is_file())


if __name__ == "__main__":
    unittest.main()
