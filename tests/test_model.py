import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from model import (alerts, benchling_index, references, validate, validate_id, validate_outline,
                   validate_shapes)


def record(kind, ident, **values):
    return {"id": ident, "kind": kind, "date": "2026-04-16", "title": ident, **values}


def notebook(*items):
    return {r["id"]: r for r in items}


class TestRecords(unittest.TestCase):
    def test_required_types_and_unknown_fields(self):
        for changes in (
            {"date": "2026-02-29"}, {"date": "20260416"}, {"kind": []},
            {"title": " "}, {"completed": "one"}, {"plan": [""]},
            {"observations": [None]}, {"tomorow": []}, {"status": None},
            {"links": ["D"]}, {"links": ["MISSING"]},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                validate(notebook({**record("daily", "D"), **changes}))
        with self.assertRaisesRegex(ValueError, "match"):
            validate({"A": record("design", "B")})
        with self.assertRaisesRegex(ValueError, "duplicate"):
            validate(notebook(record("daily", "A"), record("daily", "B")))

    def test_file_and_id_boundaries(self):
        for val in ("", "3A", "A" * 65, "NUL", "LPT1", "CON", "A/B", "A. ", "a", 1):
            with self.subTest(ident=val), self.assertRaises(ValueError):
                validate_id(val)
        validate_id("A" * 64)
        for text in ("../config", r"folder\..\db", "NUL.txt", "https://example.org", "file:///tmp/file",
                     "javascript:foo", "//host/file", "C:relative", "x\0bad", "/"):
            with self.subTest(path=text), self.assertRaises(ValueError):
                validate(notebook(record("design", "A", attachments=[text])))
        validate(notebook(record("design", "A", attachments=[
            "/Users/me/My file.tif", r"C:\Users\me\Image.TIF", "attachments/图片 1.jpg",
        ])))

    def test_protocol_version_and_run_steps(self):
        protocol = record("protocol", "P", family="Catalog", version=1, steps=["Review file"])
        run = record("run", "R", assay="Other", protocol_id="P",
                     steps=[{"step": 1, "status": "done"}])
        blank = record("protocol", "P2", family="Catalog", version=2, status="template")
        validate(notebook(run, blank, protocol))
        for bad in ({"steps": []}, {"version": 0}, {"version": True}, {"version": 2},
                    {"steps": [{"step": 1}]}, {"status": "template"}, {"source": "../../a"}):
            with self.subTest(change=bad), self.assertRaises(ValueError):
                validate(notebook(run, blank, {**protocol, **bad}))
        for step in (True, "1", 0, 2):
            with self.subTest(step=step), self.assertRaises(ValueError):
                validate(notebook(protocol, {**run, "steps": [{"step": step, "status": "done"}]}))
        with self.assertRaisesRegex(ValueError, "step"):
            validate(notebook(blank, {**run, "protocol_id": "P2"}))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            validate(notebook(protocol, {**run, "steps": run["steps"] * 2}))
        digest = "f" * 64
        validate(notebook({**protocol, "source": f"protocols/originals/{digest}.docx",
                           "sha256": digest}))

    def test_outline_references_only_explicit_versions(self):
        first = record("protocol", "INDEX-1", family="Index", version=1, status="template")
        second = dict(first, id="INDEX-2", version=2)
        section = dict(type="section", title="Sources", scope="Document", description="Source list")
        module = dict(type="module", title="Index", scope="Collection", description="Shared directory")
        outline = [section, module, dict(module, protocol_id="INDEX-1"), dict(module, protocol_id="INDEX-1")]
        book = record("protocol", "BOOK", family="Guide", version=1, status="template", outline=outline)
        validate_outline(outline, notebook(first, second))
        validate(notebook(book, first, second))
        self.assertEqual(references(book), ["INDEX-1"])
        self.assertEqual(references(dict(book, outline=[module])), [])
        # String steps and run step rows are independent of the document outline.
        guide = dict(book, status="approved", steps=["Review index"])
        run = record("run", "R", assay="Other", protocol_id="BOOK", steps=[dict(step=1, status="done")])
        validate(notebook(first, guide, run))

    def test_outline_rules_for_working_and_approved_documents(self):
        index = record("protocol", "INDEX", family="Index", version=1, status="template")
        book = dict(index, id="BOOK", family="Guide")
        records = notebook(index, record("design", "OTHER"))
        module = dict(type="module", title="Names", scope="File", description="Directory")
        for outline in (
            None, {}, [], ["Names"], [dict(module, type="unknown")], [dict(module, extra="x")],
            [dict(module, title=" ")], [dict(module, scope=None)], [dict(module, description="")],
            [{"type": "section", "title": "Sources", "scope": "File"}],
            [dict(module, type="section", protocol_id="INDEX")], [dict(module, protocol_id="")],
            [dict(module, protocol_id="MISSING")], [dict(module, protocol_id="OTHER")],
        ):
            with self.subTest(outline=outline):
                with self.assertRaises(ValueError):
                    validate_outline(outline, records)
                with self.assertRaises(ValueError):
                    validate({**records, "BOOK": dict(book, outline=outline)})

    def test_outline_rejects_self_and_indirect_module_cycles(self):
        def document(key, target):
            row = dict(type="module", title="Sources", scope="File", description="Index", protocol_id=target)
            return record("protocol", key, family=key, version=1, status="template", outline=[row])

        for graph in (notebook(document("A", "A")),
                      notebook(document("A", "B"), document("B", "C"), document("C", "A"))):
            with self.assertRaisesRegex(ValueError, "cycle"):
                validate(graph)

    def test_shared_evidence_and_changed_reference(self):
        def construct(key, pos):
            return record("construct", key, candidates=[
                {"id": key + "-01", "status": "reviewed", "run_id": "G", "position": pos},
            ], attempts=[{"date": "2026-04-01", "label": "One", "status": "done", "run_id": "G"}])

        a, b = construct("A", "1"), construct("B", "2")
        gel = record("run", "G", assay="Gel", samples=[
            {"position": "1", "sample": "S1", "construct_id": "A"},
            {"position": "2", "sample": "S2", "construct_id": "B"},
        ])
        validate(notebook(a, b, gel))
        self.assertEqual(references(a), ["G"])
        self.assertEqual(references(gel), ["A", "B"])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            validate(notebook(a, b, {**gel, "samples": gel["samples"] * 2}))
        with self.assertRaisesRegex(ValueError, "position"):
            validate(notebook(a, construct("B", "1"), gel))
        gel["samples"][1]["position"] = "3"
        with self.assertRaisesRegex(ValueError, "position"):
            validate(notebook(a, b, gel))
        validate(notebook(a, construct("B", "3"), gel))

    def test_attempt_identity_is_local_and_independent_of_design_and_label(self):
        attempt = {"date": "2026-04-01", "label": "Archive", "status": "filed"}
        candidate = {"label": "1", "status": "reviewed"}
        a = record("construct", "A", attempts=[
            dict(attempt, id="first", design_id="D1"),
            dict(attempt, id="second", design_id="D1"),
            dict(attempt, id="third", design_id="D2"),
        ], candidates=[dict(candidate, id="C1", attempt_id="first"),
                       dict(candidate, id="C2", attempt_id="second")])
        b = record("construct", "B", attempts=[dict(attempt, id="first"), attempt])
        records = notebook(a, b, record("design", "D1"), record("design", "D2"))
        validate(records)
        self.assertEqual(references(a), ["D1", "D2"])
        for edit in ({"id": "first"}, {"id": ""}, {"id": " "}, {"id": " first"},
                     {"design_id": "A"}, {"design_id": "D3"}, {"design_id": ""}):
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                validate({**records, "B": {**b, "attempts": [*b["attempts"], {**attempt, **edit}]}})
        for key in ("second", "", " first"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "attempt_id"):
                validate({**records, "B": {**b, "candidates": [
                    dict(candidate, id="C1", attempt_id=key)]}})

    def test_benchling_identity_requires_explicit_confirmation_and_a_single_owner(self):
        candidate = {"id": "C1", "status": "confirmed", "benchling_id": "Demo/001"}
        confirmed = dict(candidate, sequence_status="confirmed")
        a = record("construct", "A", candidates=[confirmed])
        validate(notebook(a))
        self.assertEqual(benchling_index(notebook(a)), {"Demo/001": ("A", confirmed)})
        for bad in (candidate, dict(confirmed, sequence_status="pending"),
                    dict(confirmed, benchling_id=""), dict(confirmed, benchling_id=" Demo/001"),
                    dict(confirmed, benchling_id="Demo/001 ")):
            with self.subTest(row=bad), self.assertRaisesRegex(ValueError, "benchling_id"):
                validate(notebook({**a, "candidates": [bad]}))
        for invalid in (notebook(a, record("construct", "B", candidates=[confirmed])),
                        notebook({**a, "candidates": [confirmed, dict(confirmed, id="C2")]})):
            with self.assertRaisesRegex(ValueError, "duplicate"):
                validate(invalid)
        with self.assertRaisesRegex(ValueError, "expected text"):
            validate_shapes(notebook({**a, "candidates": [dict(confirmed, benchling_id=[])]}))

    def test_benchling_references_resolve_to_the_registered_item_and_position(self):
        owner = {"id": "C1", "status": "filed", "benchling_id": "Demo-1",
                 "sequence_status": "confirmed"}
        other = dict(owner, id="C2", benchling_id="Demo-2")
        a = record("construct", "A", candidates=[owner, other])
        b = record("construct", "B")
        sample = {"position": "1", "sample": "One", "construct_id": "A", "benchling_id": "Demo-1"}
        r = record("run", "R", assay="Other", samples=[sample, dict(sample, position="2")])
        validate(notebook(r, a, b))
        self.assertEqual(references(r), ["A"])
        for edit in ({"construct_id": "B"}, {"construct_id": ""}, {"benchling_id": "demo-1"},
                     {"benchling_id": ""}, {"benchling_id": "Unknown"}):
            with self.subTest(edit=edit), self.assertRaisesRegex(ValueError, "benchling_id"):
                validate(notebook(a, b, {**r, "samples": [{**sample, **edit}]}))
        with self.assertRaisesRegex(ValueError, "construct_id"):
            validate(notebook(a, {**r, "samples": [
                {k: v for k, v in sample.items() if k != "construct_id"}]}))
        owner.update(run_id="R", position="1")
        validate(notebook(r, a))
        with self.assertRaisesRegex(ValueError, "position"):
            validate(notebook(a, {**r, "samples": [dict(sample, benchling_id="Demo-2")]}))

    def test_culture_tree_transfer_and_cycle(self):
        def node(key, event, **fields):
            return record("culture", key, event=event, batch="A", cell_line="Example", **fields)

        obs = record("observation", "O", culture_id="B")
        imaging = record("run", "I", assay="Imaging", culture_ids=["B"], links=["T"])
        records = notebook(node("A", "start"), node("B", "split", parent_id="A"),
                           node("C", "freeze", parent_id="A"),
                           node("T", "transfer", parent_id="B", run_id="I"), obs, imaging)
        validate(records)
        self.assertEqual(set(references(records["T"])), {"B", "I"})
        for replacement in (
            node("A", "start", parent_id="B"), node("A", "split", parent_id="B"),
            node("T", "transfer", parent_id="B"), node("T", "split", parent_id="O"),
            {**obs, "culture_id": "I"}, {**imaging, "culture_ids": ["O"]},
            {**imaging, "culture_ids": ["B", "B"]},
        ):
            with self.subTest(record=replacement), self.assertRaises(ValueError):
                validate({**records, replacement["id"]: replacement})

    def test_schedule_alerts(self):
        def task(key, **values):
            return record("task", key, **{"status": "planned", **values})

        tasks = notebook(task("A", start="08:00", end="11:00", depends_on=["D", "E"]),
                         task("B", start="10:30", end="11:00"),
                         task("C", start="11:00", end="13:45"),
                         task("D", status="done", start="08:00", end="09:00"),
                         task("E", status="deferred"), task("F", date="2026-04-15",
                                                          start="08:00", end="11:00"))
        validate(tasks)
        self.assertEqual(alerts(tasks), {"A": ["Overlaps B", "Waiting on E"], "B": ["Overlaps A"]})
        for change in ({"status": "waiting"}, {"start": "09:00"},
                       {"start": "11:00", "end": "11:00"}, {"start": "08:00", "end": "24:00"},
                       {"depends_on": ["A"]}, {"depends_on": ["MISSING"]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate({**tasks, "E": task("E", **change)})
