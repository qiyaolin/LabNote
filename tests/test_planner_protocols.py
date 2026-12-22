"""Versioned worksheet layout checks against disposable local databases."""
import sys
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import planner_protocols as protocols
import vault


class Conflict(ValueError):
    pass


TEMPLATES = [{"id": "check"}, {"id": "review"}]


def request(uid="images", rev=0):
    modules = [
        dict(id="m1", template="check", title="Saved files", notes="Files for {subjects}",
             link=None, autoInclude=True),
        dict(id="m2", template="review", title="View files", notes="",
             link="m1", autoInclude=False),
    ]
    return dict(action="protocol", op=uuid4().hex, rev=rev,
                protocol=dict(id=uid, title="Image records", modules=modules))


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve() / "Demo"
        self.db = vault.connect(self.root, create=True, demo=True)
        self.addCleanup(self.db.close)
        protocols.initialize(self.db)

    def publish(self, body):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return protocols.publish(self.db, body, TEMPLATES, Conflict)

    def test_versions_are_immutable_and_ordered_across_reopen(self):
        first = self.publish(request())
        other = self.publish(request("other"))
        update = request(rev=1)
        update["protocol"]["modules"][1]["title"] = "Archive review"
        second = self.publish(update)
        self.assertEqual(set(first), {"id", "title", "modules", "created", "version"})
        self.assertEqual(first["modules"], request()["protocol"]["modules"])
        self.assertEqual(second["version"], 2)
        self.assertEqual(other["version"], 1)
        self.db.close()
        with closing(vault.connect(self.root)) as db:
            protocols.initialize(db)
            self.assertEqual(protocols.catalog(db), [second, other, first])
            self.assertEqual(protocols.get(db, "images", 1), first)
            self.assertEqual(protocols.get(db, "other", 1), other)
            self.assertEqual(vault.load_records(db), {})
            for uid, version in (("unknown", 1), ("images", 3), ("other", 2),
                                 ("other", True), ("images", 0), ("images", 2**80)):
                with self.subTest(uid=uid, version=version), self.assertRaises(ValueError):
                    protocols.get(db, uid, version)

    def test_retries_and_stale_revisions(self):
        original = request()
        first = self.publish(original)
        second = self.publish(request(rev=1))
        self.assertEqual(self.publish(original), first)
        for body in (dict(original, rev=2), request(rev=1), request(rev=2.0)):
            with self.assertRaises(Conflict):
                self.publish(body)
        self.assertEqual(protocols.catalog(self.db), [second, first])

    def test_caller_can_roll_back(self):
        self.db.execute("BEGIN IMMEDIATE")
        protocols.publish(self.db, request(), TEMPLATES, Conflict)
        self.db.rollback()
        self.assertEqual(protocols.catalog(self.db), [])

    def test_reject_plan_fields_at_every_level(self):
        for level in ("request", "protocol", "module"):
            for key in ("subjects", "date", "actual", "doneDay", "rows", "value"):
                body = request()
                target = {"request": body, "protocol": body["protocol"],
                          "module": body["protocol"]["modules"][1]}[level]
                target[key] = "this run"
                with self.subTest(level=level, field=key), self.assertRaises(ValueError):
                    self.publish(body)
        self.assertEqual(protocols.catalog(self.db), [])

    def test_invalid_module_definitions(self):
        for changes in (dict(id="m1"), dict(id="invalid id"), dict(link="m2"),
                        dict(link="absent"), dict(link=[]), dict(autoInclude=1),
                        dict(autoInclude=True), dict(template="unknown"), dict(notes="x"*401),
                        dict(title=""), dict(title="x"*121), dict(notes="a\nb")):
            body = request()
            body["protocol"]["modules"][1].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.publish(body)
        reversed_order = request()
        reversed_order["protocol"]["modules"].reverse()
        with self.assertRaises(ValueError):
            self.publish(reversed_order)
        self.assertEqual(protocols.catalog(self.db), [])

    def test_invalid_series_and_request_fields(self):
        for changes in (dict(op=""), dict(op="o"*65), dict(action="save"), dict(rev=True)):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.publish(dict(request(), **changes))
        for changes in (dict(id=""), dict(id="x"*65), dict(title=" "), dict(modules=[])):
            body = request()
            body["protocol"].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.publish(body)
        self.assertEqual(protocols.catalog(self.db), [])

    def test_reject_non_demo_before_creating_tables(self):
        with closing(vault.connect(self.root.parent / "No demo", create=True)) as db:
            with self.assertRaises(ValueError):
                protocols.initialize(db)
            self.assertIsNone(db.execute(
                "SELECT 1 FROM sqlite_master WHERE name='planner_protocols'").fetchone())


if __name__ == "__main__":
    unittest.main()
