"""Local document editor tests. All notebooks and input data are disposable."""
from contextlib import closing, redirect_stderr, redirect_stdout
from http.client import HTTPConnection
from io import StringIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import private_editor as editor
import vault


class PrivateEditorTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "Notebook 私人"
        vault.connect(self.root, create=True).close()

    def start(self):
        self.server = editor.serve(self.root, 0)
        self.addCleanup(self.server.server_close)
        self.host, self.port = self.server.server_address
        self.assertEqual(self.host, "127.0.0.1")
        self.headers = {"Origin": f"http://{self.host}:{self.port}",
                        "X-LabNote-Session": self.server.token,
                        "Content-Type": "application/json; charset=utf-8"}
        thread = Thread(target=self.server.serve_forever, args=(0.02,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, body=None, *, path="/api", status=200, headers=None, mime="application/json"):
        if isinstance(body, dict):
            body = json.dumps(body).encode()
        with closing(HTTPConnection(self.host, self.port, timeout=5)) as client:
            client.request("GET" if body is None else "POST", path, body,
                           self.headers if headers is None else headers)
            with client.getresponse() as response:
                raw = response.read()
                self.assertEqual(response.status, status)
                self.assertNotIn(self.server.token.encode(), raw)
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
                self.assertEqual(response.getheader("Referrer-Policy"), "no-referrer")
                self.assertEqual(response.headers.get_content_type(), mime)
                policy = response.getheader("Content-Security-Policy")
                for directive in ("default-src 'none'", "frame-ancestors 'none'", "connect-src 'self'",
                                  "script-src 'self'", "style-src 'self'"):
                    self.assertIn(directive, policy.split("; "))
                self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
                return json.loads(raw) if response.headers.get_content_type() == "application/json" else raw

    def test_existing_private_notebook_required_at_start_and_afterwards(self):
        demo = self.root.parent / "demo"
        missing = self.root.parent / "absent"
        vault.connect(demo, create=True, demo=True).close()
        for path in (missing, demo, vault.REPO):
            with self.assertRaises(ValueError):
                editor.serve(path, 0)
        self.assertFalse(missing.exists())
        self.start()
        with closing(vault.connect(self.root)) as db, db:
            db.execute("UPDATE config SET value='1' WHERE key='demo'")
        self.request(dict(action="list"), status=400)

    def test_launcher_passes_only_a_fragment_to_the_browser(self):
        args = ["editor", "--home", str(self.root), "--port", "0", "--open",
                "--draft", "draft-123456789abc"]
        log = StringIO()
        with (redirect_stdout(log), redirect_stderr(log), patch.object(sys, "argv", args),
              patch.object(editor.Server, "serve_forever"), patch.object(editor.webbrowser, "open") as launch):
            editor.main()
            first = urlsplit(launch.call_args.args[0])
            editor.main()
            second = urlsplit(launch.call_args.args[0])
            args[-1] = "private name"
            with self.assertRaises(SystemExit):
                editor.main()
        self.assertEqual((first.hostname, first.path, first.query), ("127.0.0.1", "/", ""))
        params = parse_qs(first.fragment)
        self.assertEqual(params["draft"], ["draft-123456789abc"])
        self.assertNotEqual(params["key"], parse_qs(second.fragment)["key"])
        for value in (str(self.root), params["key"][0], params["draft"][0], args[-1]):
            self.assertNotIn(value, log.getvalue())

    def test_assets_and_data_requests_are_separate(self):
        self.start()
        assets = self.root.parent / "ui"
        assets.mkdir()
        with patch.object(editor, "ASSETS", assets):
            for name in ("index.html", "app.js", "grid.js", "calculation.js", "formula.js", "style.css", "grid.css"):
                path = "/" if name == "index.html" else "/" + name
                mime = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}[Path(name).suffix]
                (assets / name).write_bytes(name.encode())
                self.assertEqual(self.request(path=path, headers={}, mime=mime), name.encode())
            (assets / "internal.js").write_bytes(b"not served")
            for path in ("/api", "/labnote.db", "/../vault.py", "/index.html", "/api/state",
                         "/internal.js", "/grid.js?data", "/assets/grid.css", "/formula.js.map"):
                self.request(path=path, status=404)
            self.request(path="/grid.js", headers={"Origin": "https://example.invalid"}, status=403)
        with patch.object(editor, "action") as handle:
            for key, value in (("Origin", "http://127.0.0.1:8765"), ("Host", "example.invalid"),
                               ("X-LabNote-Session", "different")):
                self.request(dict(action="list"), headers={**self.headers, key: value}, status=403)
            for key in self.headers:
                headers = self.headers.copy()
                del headers[key]
                self.request(b"{}", headers=headers, status=415 if key == "Content-Type" else 403)
            self.request(b"", headers={**self.headers, "Content-Length": str(editor.LIMIT+1)}, status=413)
            for data in (b"{", b"\xff", b'{"action":"get","action":"list"}'):
                self.request(data, status=400)
            handle.assert_not_called()
        for action in (dict(action="approve"), dict(action="list", extra=True),
                       dict(action="save", id=None, revision=False, document={})):
            self.request(action, status=400)

    def test_save_reopen_conflict_and_export_failure(self):
        self.start()
        self.assertEqual(self.request(dict(action="list"))["drafts"], [])
        sheets = [dict(name="References", cells=[["Example item", "0003"], [None, ""]]),
                  dict(name="Summary", cells=[["=References!B1"]])]
        document = dict(title="Index ✨", text="零🙂" * 50000, references=[], template=None, sheets=sheets)
        save = dict(action="save", id=None, revision=0, document=document)
        saved = self.request(save)
        key = saved["id"]
        self.assertEqual(self.request(dict(action="get", id=key))["document"], document)
        self.assertEqual(self.request(dict(action="list"))["drafts"][0]["id"], key)
        exported = (self.root / "dashboard/index.html").read_text("utf-8")
        for text in (document["title"], "Example item", "=References!B1"):
            self.assertNotIn(text, exported)
        save.update(id=key, revision=saved["revision"], document=dict(document, text="Submitted text"))
        with patch.object(vault, "export", side_effect=OSError("private path")):
            saved = self.request(save)
        self.assertIn("warning", saved)
        self.assertNotIn("private path", saved["warning"])
        stale = self.request(dict(save, document=dict(document, text="Concurrent edit")), status=409)
        self.assertNotIn("Submitted text", stale["error"])
        self.assertEqual(self.request(dict(action="get", id=key))["document"], save["document"])
        with patch.object(editor.private_drafts, "listing", side_effect=RuntimeError("private path")):
            self.assertNotIn("private path", self.request(dict(action="list"), status=500)["error"])
