"""Local browser editor for drafts in an existing private notebook."""
import argparse
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
from urllib.parse import urlencode
import webbrowser

from labnote import unique_object
import private_drafts
import vault


ASSETS = Path(__file__).resolve().parent / "private_editor"
FILES = {
    "/": ("index.html", "text/html"),
    "/app.js": ("app.js", "text/javascript"),
    "/grid.js": ("grid.js", "text/javascript"),
    "/calculation.js": ("calculation.js", "text/javascript"),
    "/formula.js": ("formula.js", "text/javascript"),
    "/style.css": ("style.css", "text/css"),
    "/grid.css": ("grid.css", "text/css"),
}
LIMIT = 2 * 1024 * 1024


@contextmanager
def private_connection(root):
    # Recheck on every connection, including after a notebook has been moved.
    if (root / ".labnote-planner-demo").exists():
        raise ValueError("This is a planner demo.")
    with closing(vault.connect(root)) as db:
        if not db.execute("""SELECT 1 FROM config WHERE key='demo' AND value='0'
                              AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name='planner_plans')
                              AND NOT EXISTS (SELECT 1 FROM config WHERE key='demo_date')""").fetchone():
            raise ValueError("Expected an existing private notebook.")
        yield db


def action(root, body):
    if not isinstance(body, dict):
        raise ValueError("Invalid request.")
    with private_connection(root) as db:
        if body == {"action": "list"}:
            return private_drafts.listing(db)
        key = body.get("id")
        if body.get("action") == "get" and body.keys() == {"action", "id"} and isinstance(key, str):
            return private_drafts.get(db, key)
        if (body.get("action") != "save" or body.keys() != {"action", "id", "revision", "document"}
                or (key is not None and not isinstance(key, str))
                or type(body["revision"]) is not int or not isinstance(body["document"], dict)):
            raise ValueError("Invalid request.")
        result = private_drafts.save(db, key, body["revision"], body["document"])
        try:
            vault.export(root, db)
        except Exception:
            # The database commit already succeeded. The view is rebuildable.
            result["warning"] = "草稿已保存。只读页面未能刷新，请勿重复提交。"
        return result


class Handler(BaseHTTPRequestHandler):
    server_version = "LabNote"
    sys_version = ""
    timeout = 10

    def log_message(self, *args):
        pass

    def reply(self, code, data, mime="application/json"):
        if mime == "application/json":
            data = vault.packed(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; "
                         "style-src 'self'; connect-src 'self'; img-src 'self' data:; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        messages = {
            400: "请检查草稿内容、引用及所选版本。",
            403: "当前窗口未获得访问权限，请从私人编辑器启动器重新打开。",
            404: "找不到该页面。",
            409: "草稿或引用版本已更新，请核对最新内容。",
            413: "本次提交过大。",
            415: "提交格式不受支持。",
            500: "无法完成该操作，请检查私人库状态。",
        }
        self.reply(code, {"error": messages.get(code, "请求不受支持。")})

    def dispatch(self):
        host = f"127.0.0.1:{self.server.server_port}"
        origin = self.headers.get_all("Origin")
        if self.headers.get_all("Host") != [host] or (
                (self.command == "POST" or origin) and origin != ["http://" + host]):
            return self.send_error(403)
        if self.command == "GET" and self.path in FILES:
            name, mime = FILES[self.path]
            return self.reply(200, vault.local(ASSETS, name).read_bytes(), mime)
        if self.command != "POST" or self.path != "/api":
            return self.send_error(404)
        tokens = self.headers.get_all("X-LabNote-Session", [])
        if len(tokens) != 1 or not tokens[0].isascii() or not secrets.compare_digest(tokens[0], self.server.token):
            return self.send_error(403)
        if len(self.headers.get_all("Content-Type", [])) != 1 or self.headers.get_content_type() != "application/json":
            return self.send_error(415)
        lengths = self.headers.get_all("Content-Length", [])
        if (self.headers.get_all("Transfer-Encoding") or len(lengths) != 1
                or not lengths[0].isascii() or not lengths[0].isdigit()):
            return self.send_error(400)
        size = int(lengths[0])
        if size > LIMIT:
            return self.send_error(413)
        raw = self.rfile.read(size)
        if len(raw) != size:
            return self.send_error(400)
        body = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
        self.reply(200, action(self.server.root, body))

    def do_GET(self):
        try:
            self.dispatch()
        except private_drafts.Conflict:
            self.send_error(409)
        except (ValueError, RecursionError):
            self.send_error(400)
        except (ConnectionError, TimeoutError):
            pass
        except Exception:
            self.send_error(500)

    do_POST = do_GET


class Server(ThreadingHTTPServer):
    allow_reuse_address = False

    def handle_error(self, request, client_address):
        # Do not print tracebacks containing private paths on disconnect.
        pass


def serve(home, port):
    root = vault.private_root(home)
    with private_connection(root):
        pass
    server = Server(("127.0.0.1", port), Handler)
    server.root = root
    server.token = secrets.token_urlsafe(32)
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=os.environ.get("LABNOTE_HOME") or Path.home() / "LabNote-Private")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--draft")
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    if args.draft is not None and not re.fullmatch(r"draft-[a-f0-9]{12}", args.draft):
        parser.error("Expected an internal draft ID.")
    try:
        with serve(args.home, args.port) as server:
            if args.open:
                fragment = urlencode({"key": server.token, "draft": args.draft or ""})
                if not webbrowser.open(f"http://127.0.0.1:{server.server_port}/#{fragment}"):
                    parser.error("Could not open the default browser.")
            print("LabNote private editor. Keep this window open. Press Ctrl+C to stop.", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (ValueError, OSError, sqlite3.Error, OverflowError):
        parser.error("Check the existing private notebook and whether the editor is already running.")


if __name__ == "__main__":
    main()
