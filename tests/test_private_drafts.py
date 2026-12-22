"""Document editing against a disposable notebook. No external documents are opened."""
import sys
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import journal
import private_drafts as editor
import vault


def doc(title="Catalog", text="Pending review", references=None, template=None):
    return dict(title=title, text=text, references=references or [], template=template)


class PrivateDraftTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "Empty notebook"
        self.db = vault.connect(self.root, create=True)
        self.addCleanup(self.db.close)

    def publish(self, key, record):
        preview = journal.stage(self.root, self.db, key, {"records": [record]})
        journal.approve(self.root, self.db, key, preview["confirmation"])

    def test_plain_notes_continue_after_reopen_and_keep_history(self):
        key = journal.jot(self.db, "原话", title="Safe label", questions=["Which folder?"])["draft"]
        journal.jot(self.db, "Title: do not parse", key=key)
        first = editor.get(self.db, key)
        self.assertEqual(first["document"], doc("Safe label", "原话\n\nTitle: do not parse"))
        self.assertEqual(first["history"], [])
        refs = [dict(label="Folder", location=""), dict(label="", location="X:/not/read"),
                dict(label="  ", location="")]
        saved = editor.save(self.db, key, first["revision"], doc("Private title", "Private text", refs))
        self.assertEqual(saved["questions"], ["Which folder?"])
        self.assertEqual(saved["document"]["references"], refs[:2])
        self.assertEqual(saved["history"][0]["document"], first["document"])
        self.assertEqual(editor.listing(self.db)["drafts"][0]["title"], "Private title")
        self.assertNotIn("Private text", str(editor.listing(self.db)))
        journal.jot(self.db, "Extra note", key=key)
        with closing(vault.connect(self.root)) as other:
            current = editor.get(other, key)
            self.assertEqual(current["document"]["text"], "Private text\n\nExtra note")
            self.assertEqual(current["history"][-1]["document"], saved["document"])
            another = editor.save(other, key, current["revision"], doc("Updated private title"))
            self.assertEqual(another["history"][-1]["document"], current["document"])
            self.assertEqual(journal.draft(other, key)["notes"][0]["text"], "原话")
            dashboard = Path(vault.export(self.root, other)).read_text(encoding="utf-8")
            for secret in ("Private title", "Private text", "Updated private title", "X:/not/read"):
                self.assertNotIn(secret, dashboard)

    def test_conflict_retry_and_preview_invalidation(self):
        first = editor.save(self.db, None, 0, doc())
        key = first["id"]
        with closing(vault.connect(self.root)) as other:
            saved = editor.save(other, key, 1, doc(text="Second edit"))
            self.assertEqual(editor.save(self.db, key, 1, saved["document"]), saved)
            with self.assertRaises(editor.Conflict):
                editor.save(self.db, key, 1, doc(text="Conflicting edit"))
        preview = journal.stage(self.root, self.db, key, {"records": [
            dict(id="A", date="2026-01-01", kind="design", title="Index")
        ]})
        staged = editor.get(self.db, key)
        self.assertTrue(staged["staged"])
        changed = editor.save(self.db, key, staged["revision"], doc(text="Third edit"))
        self.assertFalse(changed["staged"])
        with self.assertRaises(ValueError):
            journal.approve(self.root, self.db, key, preview["confirmation"])
        self.assertEqual(vault.load_records(self.db), {})

    def test_workbook_roundtrip_history_and_private_content(self):
        sheets = [
            dict(name="费用 明细", cells=[["Private receipt", "0.00"], [], [None, "", " 002 ", None]]),
            dict(name="Owner's copy", cells=[["='费用 明细'!B1", "Memo\nline 2"], ["=not a formula"]]),
        ]
        initial = dict(doc(text="Private workbook notes"), sheets=sheets)
        first = editor.save(self.db, None, 0, initial)
        self.assertTrue(editor.listing(self.db)["drafts"][0]["hasSheets"])
        key = first["id"]
        self.assertEqual(first["document"], initial)
        journal.jot(self.db, "Extra description", key=key)
        with closing(vault.connect(self.root)) as other:
            reopened = editor.get(other, key)
            self.assertEqual(reopened["document"]["sheets"], sheets)
            self.assertEqual(reopened["document"]["text"], "Private workbook notes\n\nExtra description")
            self.assertEqual(reopened["history"][0]["document"], initial)
            revised = dict(reopened["document"], sheets=[dict(name="Totals", cells=[["=1+2"]])])
            saved = editor.save(other, key, reopened["revision"], revised)
        self.assertEqual(saved["history"][-1]["document"], reopened["document"])
        self.assertEqual(editor.save(self.db, key, reopened["revision"], revised), saved)
        with self.assertRaises(editor.Conflict):
            editor.save(self.db, key, reopened["revision"], initial)
        self.assertEqual(editor.get(self.db, key), saved)
        dashboard = Path(vault.export(self.root, self.db)).read_text(encoding="utf-8")
        index = str(editor.listing(self.db))
        for secret in ("Private receipt", "费用 明细", "Private workbook notes", "=not a formula", "=1+2"):
            self.assertNotIn(secret, dashboard)
            self.assertNotIn(secret, index)
        cleared = editor.save(self.db, key, saved["revision"], dict(revised, sheets=[]))
        self.assertNotIn("sheets", cleared["document"])
        self.assertFalse(editor.listing(self.db)["drafts"][0].get("hasSheets"))
        self.assertEqual(cleared["history"][-1]["document"], revised)

    def test_workbook_validation_is_atomic(self):
        sheet = dict(name="Index", cells=[["Label"]])
        boundary = dict(name="名" * 31, cells=[[] for _ in range(499)] + [[None] * 51 + ["x" * 8192]])
        sheets = [boundary, *(dict(name=str(i), cells=[]) for i in range(23))]
        original = editor.save(self.db, None, 0, dict(doc(), sheets=sheets))
        self.assertEqual(original["document"]["sheets"], sheets)
        invalid = [None, {}, [None], sheets + [sheet], [dict(sheet, extra=1)], [dict(name="Only name")],
                   [sheet, dict(sheet, name="INDEX")], [dict(sheet, name="Straße"), dict(sheet, name="STRASSE")]]
        for name in ("", " ", "x" * 32, None, "'Left", "Right'", *"[]:*?/\\"):
            invalid.append([dict(sheet, name=name)])
        for cells in (None, [None], [1], [[False]], [[1]], [[{}]], [[[]]], [["x" * 8193]],
                      [[]] * 501, [[None] * 53]):
            invalid.append([dict(sheet, cells=cells)])
        for i, value in enumerate(invalid):
            with self.subTest(i=i), self.assertRaises(ValueError):
                editor.save(self.db, original["id"], original["revision"], dict(doc(), sheets=value))
        self.assertEqual(editor.get(self.db, original["id"]), original)
        self.assertEqual(vault.load_records(self.db), {})

    def test_template_and_version_are_pinned_without_exposing_unrelated_content(self):
        template = journal.jot(self.db, "Template raw text", template_title="Index guide")["draft"]
        before = [dict(type="section", title="Sources", scope="Document", description="Source file")]
        journal.update_outline(self.db, template, 1, before)
        original = doc(template=dict(id=template, revision=2))
        current = editor.save(self.db, None, 0, original)
        key = current["id"]
        after = [dict(before[0], title="Files")]
        journal.update_outline(self.db, template, 2, after)
        self.assertEqual(editor.listing(self.db)["templates"][0]["outline"], after)
        with self.assertRaises(editor.Conflict):
            editor.save(self.db, None, 0, original)
        version = dict(id="REF-V1", kind="protocol", status="template", title="Reference guide",
                       family="Index", version=1, date="2026-01-01", notes="Private archive notes")
        self.publish(template, version)
        saved = editor.save(self.db, key, 1, dict(original, text="After publication"))
        self.assertEqual(saved["templateSnapshot"], dict(title="Index guide", outline=before))
        switched = editor.save(self.db, key, 2, doc(template=dict(id="REF-V1", version=1)))
        self.assertEqual(switched["templateSnapshot"], dict(title="Reference guide", outline=after))
        self.assertEqual(switched["history"][-1]["templateSnapshot"], saved["templateSnapshot"])
        index = editor.listing(self.db)
        self.assertEqual(index["templates"], [])
        self.assertEqual(index["versions"], [dict(id="REF-V1", title="Reference guide", family="Index", version=1)])
        for value in ("Template raw text", "Private archive notes"):
            self.assertNotIn(value, str(switched))
            self.assertNotIn(value, str(index))
        with self.assertRaises(ValueError):
            editor.save(self.db, key, 3, doc(template=dict(id="REF-V1", version=2)))
        self.assertEqual(editor.get(self.db, key), switched)

    def test_protected_drafts_and_demo_are_refused(self):
        archived = journal.jot(self.db, "Original")["draft"]
        self.publish(archived, dict(id="INDEX", date="2026-01-01", title="Index", kind="design"))
        protected = [archived, journal.jot(self.db, "File", source={"original_name": "index.txt"})["draft"],
                     journal.jot(self.db, "Guide", template_title="Document guide")["draft"],
                     journal.jot(self.db, "Image metadata", title="Figure labels · PIC")["draft"]]
        self.assertEqual(editor.listing(self.db)["drafts"], [])
        for key in protected:
            with self.assertRaises(ValueError):
                editor.get(self.db, key)
            with self.assertRaises(ValueError):
                editor.save(self.db, key, 1, doc())
        other = vault.connect(self.root.parent / "Demo", create=True, demo=True)
        self.addCleanup(other.close)
        key = journal.jot(other, "Demo entry")["draft"]
        for op, args in ((editor.listing, ()), (editor.get, (key,)), (editor.save, (None, 0, doc()))):
            with self.assertRaises(ValueError):
                op(other, *args)

    def test_invalid_documents_are_rejected_without_partial_saves(self):
        for invalid in (doc(title=" "), doc(title="x" * 201), doc(text="x" * 100001),
                        doc(references=[dict(label="x" * 201, location="")]),
                        doc(references=[dict(label="", location="x" * 2049)]),
                        doc(template=dict(id="V1", version=True)), doc(template=dict(id="V1", revision=0)),
                        dict(doc(), staged=True), doc(template=dict(id="A", revision=1, version=1))):
            with self.assertRaises(ValueError):
                editor.save(self.db, None, 0, invalid)
        self.assertEqual(editor.listing(self.db)["drafts"], [])
