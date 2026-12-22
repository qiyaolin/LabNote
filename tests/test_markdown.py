"""Markdown exports use fabricated records and never require an actual notebook."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from markdown import blank_templates, render
from model import validate


def record(kind, rid, **values):
    return dict(kind=kind, id=rid, date="2026-05-10", title="Example " + rid) | values


def pages(*rows):
    records = {r["id"]: r for r in rows}
    validate(records)
    return render(records)


class MarkdownTests(unittest.TestCase):
    def test_connections_show_direction_date_and_single_link_per_record(self):
        files = pages(
            record("design", "INDEX", links=["LINK", "PLAN", "OUT"]),
            record("design", "LINK", links=["INDEX"], date="2026-05-09"),
            record("task", "PLAN", status="planned", date="2026-05-11"),
            record("design", "OUT", date="2026-05-12"),
            record("run", "IN", assay="Other", design_id="INDEX", date="2026-05-13"),
        )
        index = files["experiments/INDEX.md"]
        table = index.split("**Record connections**")[1]
        self.assertIn("| Mutual | 2026-05-09 | [LINK · Example LINK]", table)
        self.assertIn("| Outgoing | 2026-05-11 | PLAN |", table)
        self.assertIn("| Outgoing | 2026-05-12 | [OUT · Example OUT]", table)
        self.assertIn("| Incoming | 2026-05-13 | IN |", table)
        self.assertEqual(table.count("| Mutual |"), 1)
        for rid in ["IN", "OUT", "LINK", "PLAN"]:
            self.assertEqual(index.count(f"../experiments/{rid}.md"), 1)
        self.assertIn("| Mutual | 2026-05-10 | [INDEX", files["experiments/LINK.md"])
        self.assertIn("Calendar [2026-05-10](../dashboard/index.html#calendar/2026-05-10)", index)

    def test_same_day_navigation_is_independent_of_connections(self):
        files = pages(
            record("daily", "DAY", links=["A", "B"]),
            record("design", "A", links=["DAY"]),
            record("design", "B"),
            record("design", "C", links=["DAY"]),
            record("design", "OTHER"),
        )
        day = files["daily/2026-05-10.md"]
        self.assertEqual(day.count("\n## "), 6)
        table = day.split("**Record connections**")[1]
        self.assertIn("| Mutual | 2026-05-10 | A |", table)
        self.assertIn("| Outgoing | 2026-05-10 | B |", table)
        self.assertIn("| Incoming | 2026-05-10 | C |", table)
        self.assertNotIn("OTHER", table)
        self.assertNotIn("**Record connections**", files["experiments/OTHER.md"])
        for rid in ["A", "B", "C", "OTHER"]:
            self.assertEqual(day.count(f"../experiments/{rid}.md"), 1)
            record_page = files[f"experiments/{rid}.md"]
            self.assertEqual(record_page.count("../daily/2026-05-10.md"), 1)
            self.assertNotIn("#calendar/", record_page)

    def test_daily_timeline_and_plan(self):
        files = pages(
            record("daily", "D1", plan=["Review"], completed=["Saved"], links=["T1"]),
            record("design", "EXP", objective="Study A"),
            record("task", "T1", status="done", start="11:00", end="11:30", links=["EXP"]),
            record("task", "T2", status="planned", depends_on=["T1"], links=["EXP"],
                   date="2026-05-11"),
            record("run", "IMG", assay="Imaging", design_id="EXP",
                   fields_of_view="4", repeat="R02"),
        )
        day = files["daily/2026-05-10.md"]
        self.assertEqual(day.count("\n## "), 6)
        self.assertIn("## 1. Today's Plan\n\n- Review", day)
        self.assertIn("## 6. Plan for Tomorrow", day)
        self.assertEqual(day.count("../experiments/T1.md"), 1)
        self.assertIn("../experiments/IMG.md", day)
        self.assertNotIn("T2.md", day)
        plan = files["experiments/EXP.md"]
        self.assertIn("11:00–11:30", plan)
        self.assertIn("../experiments/T2.md", plan)
        self.assertIn("R02", plan)
        self.assertIn("../daily/2026-05-10.md", plan)
        self.assertIn("| Fields of view | 4 |", files["experiments/IMG.md"])

    def test_document_outline_links_only_the_selected_module_version(self):
        files = pages(
            record("protocol", "CATALOG", family="Catalog", version=4, status="template", outline=[
                dict(type="module", title="Index", scope="Per file", description="Original name",
                     protocol_id="IDX-1"),
                dict(type="section", title="Title | source", scope="<Folder>", description="A\nB"),
                dict(type="module", title="Index", scope="Per folder", description="Current name"),
            ]),
            record("protocol", "IDX-1", family="Index", title="Index", version=1, steps=["Read title"]),
            record("protocol", "IDX-2", family="Index", title="Index", version=2, steps=["Read name"]),
        )
        catalog = files["protocols/CATALOG.md"]
        self.assertIn("## Document Outline", catalog)
        self.assertIn(
            "| Module | Index | Per file | Original name | [IDX-1 · Index](../protocols/IDX-1.md) · v1 |\n"
            "| Section | Title &#124; source | &lt;Folder&gt; | A<br>B | — |\n"
            "| Module | Index | Per folder | Current name | No version selected |", catalog)
        self.assertNotIn("## Steps", catalog)
        self.assertNotIn("IDX-2", catalog)
        self.assertEqual(catalog.count("../protocols/IDX-1.md"), 1)
        self.assertIn("../protocols/CATALOG.md", files["protocols/IDX-1.md"])
        self.assertIn("## Steps", files["protocols/IDX-1.md"])

    def test_approved_step_and_shared_evidence(self):
        files = pages(
            record("protocol", "V1", family="Review", version=1, steps=["Old A", "Old B"]),
            record("protocol", "V2", family="Review", version=2, steps=["New A"]),
            record("run", "G", assay="Gel", protocol_id="V1",
                   steps=[dict(step=2, status="done", actual="Saved")],
                   samples=[dict(position=n, sample="Sample " + n, construct_id=rid)
                            for n, rid in [("1", "A"), ("2", "B")]]),
            record("construct", "A", candidates=[dict(id="X", status="pending",
                                                      run_id="G", position="1")]),
            record("construct", "B"),
        )
        run = files["experiments/G.md"]
        self.assertIn("| 1 | Old A | — | — | — |", run)
        self.assertIn("| 2 | Old B | done | Saved | — |", run)
        self.assertNotIn("New A", run)
        self.assertIn("protocols/V1.md", run)
        self.assertIn("experiments/G.md", files["protocols/V1.md"])
        self.assertIn("| Mutual | 2026-05-10 | A |", run)
        self.assertIn("| Outgoing | 2026-05-10 | B |", run)
        for rid in ("A", "B"):
            self.assertIn(f"experiments/{rid}.md", run)
            self.assertIn("experiments/G.md", files[f"experiments/{rid}.md"])

    def test_archival_metadata_keeps_stable_ids_and_escapes_temporary_names(self):
        files = pages(
            record("design", "DESIGN"),
            record("construct", "ITEM", attempts=[
                dict(id="A1", date="2026-05-09", label="First | review",
                     status="closed", design_id="DESIGN"),
                dict(id="A2", date="2026-05-10", label="Second review", status="open"),
            ], candidates=[
                dict(id="C1", attempt_id="A1", label="Temp | <A>", status="saved",
                     sequence_status="confirmed", benchling_id="B-001"),
                dict(id="C2", attempt_id="A2", label="Temp | <A>", status="pending",
                     sequence_status="Review | pending"),
            ]),
            record("run", "MAP", assay="Other", samples=[
                dict(position="1", sample="Sample A", construct_id="ITEM", benchling_id="B-001"),
                dict(position="2", sample="Sample B"),
            ]),
        )
        item = files["experiments/ITEM.md"]
        self.assertIn("| Date | Attempt ID | Attempt | Status | Design archive | Run |", item)
        self.assertIn("| A1 | First &#124; review | closed | [DESIGN](../experiments/DESIGN.md)", item)
        self.assertEqual(item.count("../experiments/DESIGN.md"), 1)
        self.assertIn("| A2 | Second review | open | — | — |", item)
        self.assertIn("| Clone ID | Attempt ID | Temporary name | Status | Sequence status | Benchling ID |", item)
        self.assertIn("| C1 | A1 | Temp &#124; &lt;A&gt; | saved | confirmed | B-001 |", item)
        self.assertIn("| C2 | A2 | Temp &#124; &lt;A&gt; | pending | Review &#124; pending | — |", item)
        samples = files["experiments/MAP.md"]
        self.assertIn("| Construct | Benchling ID | Culture |", samples)
        self.assertIn("| Sample A | [ITEM](../experiments/ITEM.md) | B-001 |", samples)
        self.assertIn("| 2 | Sample B | — | — | — | — |", samples)

    def test_daily_attempt_index_uses_attempt_date_and_stable_id(self):
        files = pages(
            record("daily", "ORIGIN", date="2026-05-08"),
            record("daily", "DAY"),
            record("construct", "MASTER", date="2026-05-08", attempts=[
                dict(id="R 1/#|]", date="2026-05-10", label="Review | <A>", status="Open | new"),
                dict(date="2026-05-10", label="Older entry", status="done"),
                dict(id="R2", date="2026-05-12", label="Future review", status="planned"),
            ]),
            record("construct", "SECOND", date="2026-05-09", attempts=[
                dict(id="R 1/#|]", date="2026-05-10", label="Another review", status="pending"),
            ]),
        )
        day = files["daily/2026-05-10.md"]
        self.assertEqual(day.count("\n## "), 6)
        self.assertNotIn("**Attempts for this day**", files["daily/2026-05-08.md"])
        attempts = day.split("**Attempts for this day**")[1]
        for master in ["MASTER", "SECOND"]:
            self.assertIn(f"| {master} |", attempts)
            url = f"../dashboard/index.html#record/{master}/attempt/R%201%2F%23%7C%5D"
            self.assertEqual(attempts.count(url), 1)
        self.assertIn("| Review &#124; &lt;A&gt; | Open &#124; new |", attempts)
        self.assertNotIn("Older entry", day)
        self.assertNotIn("Future review", day)
        self.assertNotIn("**Record connections**", day)
        master = files["experiments/MASTER.md"]
        self.assertIn("[2026-05-10](../daily/2026-05-10.md)", master)
        self.assertIn("[2026-05-12](../dashboard/index.html#calendar/2026-05-12)", master)
        self.assertIn("| 2026-05-10 | — | Older entry |", master)
        self.assertNotIn("**Record connections**", master)

    def test_legacy_records_keep_original_columns(self):
        files = pages(
            record("construct", "ITEM",
                   attempts=[dict(date="2026-05-09", label="Review", status="closed")],
                   candidates=[dict(id="C1", status="pending")]),
            record("run", "MAP", assay="Other",
                   samples=[dict(position="1", sample="Sample A", construct_id="ITEM")]),
        )
        item = files["experiments/ITEM.md"]
        self.assertIn("| Date | Attempt | Status | Run |", item)
        self.assertIn("| Clone ID | Status | Evidence | Position | Conclusion | Storage |", item)
        self.assertIn("| Position | Sample | Construct | Culture | Result |", files["experiments/MAP.md"])

    def test_chronological_cultivation_log_with_branch_details(self):
        culture = dict(batch="B01", cell_line="Sample line")
        files = pages(
            record("daily", "DAY", links=["BR", "OBS", "OUT"]),
            record("culture", "BASE", event="start", date="2026-05-09", **culture),
            record("culture", "BR", event="split", parent_id="BASE", passage="P2",
                   vessel="Vessel A", attachments=["attachments/start.png"], **culture),
            record("culture", "OUT", event="transfer", parent_id="BR", run_id="R",
                   date="2026-05-12", **culture),
            record("culture", "STORED", event="freeze", parent_id="BASE", **culture),
            record("observation", "OBS", culture_id="BR", action="Reviewed",
                   next_action="Review B", confluency="Unmeasured", morphology="Marked | field",
                   attachments=["attachments/day #1.jpg"]),
            record("observation", "LATER", culture_id="BR", action="Logged",
                   date="2026-05-11"),
            record("run", "R", assay="WB"),
        )
        base = files["experiments/BASE.md"]
        self.assertNotIn("mermaid", base)
        log = base.split("## Cultivation Log")[1]
        self.assertEqual(log.count("| [2026-"), 6)
        self.assertIn("[2026-05-10](../daily/2026-05-10.md)", log)
        self.assertIn("[2026-05-11](../dashboard/index.html#calendar/2026-05-11)", log)
        self.assertIn("From [BR]", log)
        self.assertIn("To [R]", log)
        self.assertIn("On [BR]", log)
        self.assertIn("attachments/day%20%231.jpg", log)
        self.assertIn("attachments/start.png", log)
        self.assertIn("experiments/OBS.md", log)
        self.assertLess(log.index("Reviewed"), log.index("Logged"))
        self.assertLess(log.index("Logged"), log.index("Transfer"))
        self.assertNotIn("experiments/LATER.md", files["experiments/STORED.md"])
        self.assertIn("experiments/R.md", base)
        self.assertIn("experiments/BASE.md", files["experiments/OUT.md"])
        self.assertIn("experiments/OUT.md", files["experiments/R.md"])
        self.assertIn("../dashboard/index.html#culture/BR", files["experiments/BR.md"])
        self.assertIn("Back to batch [BASE]", files["experiments/OBS.md"])
        day = files["daily/2026-05-10.md"]
        self.assertEqual(day.count("\n## "), 6)
        for rid in ["BR", "OBS", "STORED", "R", "OUT"]:
            self.assertEqual(day.count(f"../experiments/{rid}.md"), 1)
        table = day.split("**Cell culture**")[1].split("## 4.")[0]
        for value in ["P2", "Vessel A", "Unmeasured", "Marked &#124; field", "Review B",
                      "attachments/day%20%231.jpg", "experiments/BR.md", "experiments/OBS.md"]:
            self.assertIn(value, table)
        self.assertNotIn("experiments/OUT.md", table)
        self.assertNotIn("experiments/LATER.md", day)

    def test_data_never_becomes_html_or_an_image_embed(self):
        title = "Example | <span>\n\n![foreign](other.png)"
        files = pages(record("run", "G", assay="PCR", title=title, result="-1.2 vs 2.3 in A_01",
                             settings="1.3",
                             samples=[dict(position="1", sample="A | B")],
                             attachments=["attachments/test #1 (x).txt", "/local/a b.pdf",
                                          r"C:\Notes\a b.pdf"]))
        page = files["experiments/G.md"]
        self.assertNotIn("<span>", page)
        self.assertNotIn("![foreign]", page)
        self.assertIn("A &#124; B", page)
        self.assertIn("-1.2 vs 2.3 in A_01", page)
        self.assertIn("| Settings | 1.3 |", page)
        self.assertIn("(../attachments/test%20%231%20%28x%29.txt)", page)
        self.assertIn("(file:///local/a%20b.pdf)", page)
        self.assertIn("(file:///C:/Notes/a%20b.pdf)", page)

    def test_public_templates_track_views(self):
        self.assertEqual(render({}), {})
        templates = blank_templates()
        for name, content in templates.items():
            with self.subTest(name=name):
                self.assertEqual((ROOT / "templates" / name).read_text(encoding="utf-8"), content)
        self.assertIn("Well Map", templates["pcr.md"])
        self.assertIn("Lane Map", templates["gel.md"])
        self.assertIn("Antibodies", templates["wb.md"])
        self.assertNotIn("Antibodies", templates["pcr.md"])
        self.assertIn("Fields of view", templates["imaging.md"])
        self.assertIn("Analysis version", templates["analysis.md"])
