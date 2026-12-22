"""Transport and notebook isolation tests, using only disposable notebooks."""
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import planner_demo as demo
import vault


class DemoFolder(unittest.TestCase):
    def test_existing_notebooks_are_not_opened(self):
        with TemporaryDirectory() as folder:
            for is_demo in (True, False):
                root = Path(folder).resolve() / str(is_demo)
                vault.connect(root, create=True, demo=is_demo).close()
                with patch.object(vault, "connect") as connect, self.assertRaises(ValueError):
                    demo.prepare(root)
                connect.assert_not_called()

    def test_reopening_checks_both_database_identifiers(self):
        with TemporaryDirectory() as folder:
            for statement in ("UPDATE config SET value='0' WHERE key='demo'", "DROP TABLE planner_plans"):
                root = demo.prepare(Path(folder).resolve() / statement.split()[0])
                self.assertEqual(demo.prepare(root), root)
                with closing(vault.connect(root)) as db, db:
                    db.execute(statement)
                with self.assertRaises(ValueError):
                    demo.prepare(root)


class DemoHttp(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.server = demo.serve(Path(folder.name).resolve(), 0)
        self.addCleanup(self.server.server_close)
        self.host, self.port = self.server.server_address
        self.assertEqual(self.host, "127.0.0.1")
        self.headers = {"Origin": f"http://{self.host}:{self.port}", "X-LabNote": "planner",
                        "Content-Type": "application/json; charset=utf-8"}
        quiet = patch.object(demo.Handler, "log_message")
        quiet.start()
        self.addCleanup(quiet.stop)
        thread = Thread(target=self.server.serve_forever, args=(0.02,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, path, body=None, headers=None, status=200):
        with closing(HTTPConnection(self.host, self.port, timeout=4)) as client:
            client.request("GET" if body is None else "POST", path, body, headers or {})
            with client.getresponse() as response:
                self.assertEqual(response.status, status)
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
                self.assertIn("frame-ancestors 'none'", response.getheader("Content-Security-Policy"))
                self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
                raw = response.read()
                return json.loads(raw) if response.headers.get_content_type() == "application/json" else raw

    def test_static_whitelist_and_host(self):
        assets = self.server.root / "assets"
        assets.mkdir()
        with patch.object(demo, "ASSETS", assets):
            for name in ("index.html", "style.css", "app.js", "views.js"):
                (assets / name).write_bytes(name.encode())
                self.assertEqual(self.request("/" + name), name.encode())
            self.assertEqual(self.request("/"), b"index.html")
        for path in ("/labnote.db", "/../vault.py", "/assets", "/api/action"):
            self.request(path, status=404)
        self.request("/api/state", headers={"Host": "example.invalid"}, status=403)
        self.request("/api/state", headers={"Origin": "https://example.invalid"}, status=403)

    def test_malformed_or_foreign_actions_do_not_reach_the_planner(self):
        with patch.object(demo.planner, "handle") as handle:
            for key in self.headers:
                headers = dict(self.headers)
                del headers[key]
                self.request("/api/action", b"{}", headers, 415 if key == "Content-Type" else 403)
            self.request("/api/action", b"{}", {**self.headers, "Origin": "null"}, 403)
            for invalid in (b"[1,2]", b"{", b"\xff"):
                self.request("/api/action", invalid, self.headers, 400)
            # A rejected length must not make the server wait for the body.
            oversized = {**self.headers, "Content-Length": str(demo.LIMIT + 1)}
            self.request("/api/action", b"", oversized, 413)
            handle.assert_not_called()

    def test_dispatch_validation_conflicts_and_closed_connections(self):
        self.assertIsInstance(self.request("/api/state"), dict)
        with patch.object(demo.planner, "handle", return_value={"saved": True}) as handle:
            self.assertEqual(self.request("/api/action", b'{"key": 1}', self.headers), {"saved": True})
            root, db, body = handle.call_args.args
            self.assertEqual(root, self.server.root)
            self.assertEqual(body, {"key": 1})
            with self.assertRaises(sqlite3.ProgrammingError):
                db.execute("SELECT 1")
            for failure, status in [(ValueError("invalid"), 400), (demo.planner.Conflict("stale"), 409)]:
                handle.side_effect = failure
                self.assertEqual(self.request("/api/action", b"{}", self.headers, status),
                                 {"error": str(failure)})
            handle.side_effect = sqlite3.Error("internal path")
            result = self.request("/api/action", b"{}", self.headers, 500)
            self.assertNotIn("internal path", result["error"])
