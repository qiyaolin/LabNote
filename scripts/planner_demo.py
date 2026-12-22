"""Run the planner on loopback, exclusively in a dedicated example notebook."""
import argparse
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
import webbrowser

import planner
import planner_attachments
import planner_protocols
import vault

ASSETS = Path(__file__).resolve().parent / "planner"
FILES = {
    "/": ("index.html", "text/html"),
    "/index.html": ("index.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
    "/views.js": ("views.js", "text/javascript"),
    "/protocol.js": ("protocol.js", "text/javascript"),
    "/readings.js": ("readings.js", "text/javascript"),
    "/cloning.js": ("cloning.js", "text/javascript"),
    "/html.js": ("html.js", "text/javascript"),
    "/plate.js": ("plate.js", "text/javascript"),
    "/wb_tiff.js": ("wb_tiff.js", "text/javascript"),
    "/workbench_engine.js": ("workbench_engine.js", "text/javascript"),
    "/workbench_gel.js": ("workbench_gel.js", "text/javascript"),
    "/workbench_photo.js": ("workbench_photo.js", "text/javascript"),
    "/workbench_sample.js": ("workbench_sample.js", "text/javascript"),
    "/workbench_view.js": ("workbench_view.js", "text/javascript"),
}
MARKER = ".labnote-planner-demo"
LIMIT = 512 * 1024


def check_demo(db):
    authorized = db.execute("""
        SELECT 1 FROM config WHERE key='demo' AND value='1' AND EXISTS (
            SELECT 1 FROM sqlite_master WHERE type='table' AND name='planner_plans'
        )
    """).fetchone()
    if not authorized:
        raise ValueError("Expected a dedicated LabNote planner demo.")


def open_demo(root):
    # Reject other notebooks before opening even their metadata.
    if not vault.local(root, MARKER).is_file():
        raise ValueError("Choose a new folder or an existing LabNote planner demo.")
    db = vault.connect(root)
    try:
        check_demo(db)
        return db
    except BaseException:
        db.close()
        raise


def prepare(home):
    root = vault.private_root(home)
    if root.is_dir() and any(root.iterdir()):
        with closing(open_demo(root)) as db, db:
            planner_protocols.initialize(db)
    else:
        with closing(vault.connect(root, create=True, demo=True)) as db, db:
            planner.initialize(db)
            check_demo(db)
        vault.local(root, MARKER).touch(exist_ok=False)
    return root


class Handler(BaseHTTPRequestHandler):
    server_version = "LabNote"
    sys_version = ""
    timeout = 10

    def reply(self, code, data, mime="application/json"):
        if mime == "application/json":
            data = vault.packed(data).encode("utf-8")
        self.send_response(code)
        ct = mime if mime.startswith("image/") else mime + "; charset=utf-8"
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; "
                         "style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        self.reply(code, {"error": self.responses[code][0]})

    def dispatch(self):
        host = f"127.0.0.1:{self.server.server_port}"
        origin = self.headers.get_all("Origin")
        if self.headers.get_all("Host") != [host] or (
            (self.command == "POST" or origin) and origin != ["http://" + host]
        ):
            return self.send_error(403)
        path = self.path.partition("?")[0]
        if self.command == "GET" and path in FILES:
            name, mime = FILES[path]
            return self.reply(200, vault.local(ASSETS, name).read_bytes(), mime)
        if self.command == "GET" and path.startswith("/api/attachment/"):
            filename = path[len("/api/attachment/"):]
            root = self.server.root
            with closing(open_demo(root)):
                try:
                    raw_img, mime = planner_attachments.read_attachment(root, filename)
                except FileNotFoundError:
                    return self.send_error(404)
                except ValueError as exc:
                    return self.reply(400, {"error": str(exc)})
            return self.reply(200, raw_img, mime)
        if self.command == "POST" and path == "/api/upload":
            if self.headers.get_all("X-LabNote") != ["planner"]:
                return self.send_error(403)
            lengths = self.headers.get_all("Content-Length", [])
            if "Transfer-Encoding" in self.headers or len(lengths) != 1 or not lengths[0].isdigit():
                return self.send_error(400)
            size = int(lengths[0])
            if size <= 0 or size > planner_attachments.MAX_IMAGE_BYTES:
                return self.send_error(413 if size > planner_attachments.MAX_IMAGE_BYTES else 400)
            raw_img = self.rfile.read(size)
            if len(raw_img) != size:
                return self.send_error(400)
            root = self.server.root
            with closing(open_demo(root)):
                try:
                    meta = planner_attachments.store_image_bytes(root, raw_img, self.headers.get("X-File-Name"))
                except ValueError as exc:
                    return self.reply(400, {"error": str(exc)})
            return self.reply(200, meta)
        if self.command == "POST" and path == "/api/action":
            if self.headers.get_all("X-LabNote") != ["planner"]:
                return self.send_error(403)
            if self.headers.get_content_type() != "application/json":
                return self.send_error(415)
            lengths = self.headers.get_all("Content-Length", [])
            if "Transfer-Encoding" in self.headers or len(lengths) != 1 or not lengths[0].isdigit():
                return self.send_error(400)
            size = int(lengths[0])
            if size > LIMIT:
                return self.send_error(413)
            raw = self.rfile.read(size)
            if len(raw) != size:
                return self.send_error(400)
            body = json.loads(raw.decode("utf-8"))
            if not isinstance(body, dict):
                return self.send_error(400)
        elif self.command != "GET" or path != "/api/state":
            return self.send_error(404)

        root = self.server.root
        with closing(open_demo(root)) as db:
            try:
                result = planner.state(db) if path == "/api/state" else planner.handle(root, db, body)
            except planner.Conflict as exc:
                return self.reply(409, {"error": str(exc)})
            except ValueError as exc:
                return self.reply(400, {"error": str(exc)})
        self.reply(200, result)

    def do_GET(self):
        try:
            self.dispatch()
        except (ValueError, RecursionError):
            self.send_error(400)
        except (ConnectionError, TimeoutError):
            pass
        except Exception as exc:
            # Keep paths and exception details out of HTTP responses.
            self.log_error("Planner failed: %s", type(exc).__name__)
            self.send_error(500)

    do_POST = do_GET


def serve(home, port):
    root = prepare(home)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.root = root
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=Path.home() / "LabNote-Planner-Demo")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="Open the planner in the default browser.")
    args = parser.parse_args()
    try:
        with serve(args.home, args.port) as server:
            url = f"http://127.0.0.1:{server.server_port}/"
            print(url, flush=True)
            print("LabNote Planner demo. Use fictional data only. Press Ctrl+C to stop.", flush=True)
            if args.open:
                webbrowser.open(url)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (ValueError, OSError, sqlite3.Error, OverflowError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
