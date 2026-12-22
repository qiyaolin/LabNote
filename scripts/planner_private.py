"""Run the Modular Experiment Workbench on loopback for an existing private notebook.

Strictly refuses demo folders or uninitialized directories. Requires a per-session token
(identical to private_editor.py) and automatically rebuilds Markdown/dashboard exports
after explicit user approval of daily English records.
"""
from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import sqlite3
from urllib.parse import urlencode
import webbrowser

import planner
import planner_attachments
import planner_demo
import vault

ASSETS = planner_demo.ASSETS
FILES = planner_demo.FILES
LIMIT = planner_demo.LIMIT


@contextmanager
def private_connection(root: Path):
    if (root / planner_demo.MARKER).exists():
        raise ValueError("当前目录是试用库，请使用私人实验库。")
    with closing(vault.connect(root)) as db:
        ok = db.execute("""
            SELECT 1 FROM config WHERE key='demo' AND value='0'
            AND NOT EXISTS (SELECT 1 FROM config WHERE key='demo_date')
        """).fetchone()
        if not ok:
            raise ValueError("请先初始化正式私人实验库（labnote.py init --confirm）。")
        planner.ensure_tables(db)
        yield db


def _with_meta(root: Path, data: dict) -> dict:
    return dict(data, mode="private", notebookName=root.name)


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
        ct = mime if mime.startswith("image/") else mime + "; charset=utf-8"
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; "
                         "style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        messages = {
            400: "请检查实验计划输入、引用和参数格式。",
            403: "当前窗口未获得私人库访问权限，请通过私人工作台启动器重新打开。",
            404: "找不到该页面。",
            409: "计划已被其他窗口或助手更新，当前输入已保留，请核对最新版本。",
            413: "本次提交过大。",
            415: "提交格式不受支持。",
            500: "无法完成该操作，请检查私人库状态。",
        }
        self.reply(code, {"error": messages.get(code, "请求不受支持。")})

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
        is_attachment = path.startswith("/api/attachment/")
        if path not in ("/api/state", "/api/action", "/api/upload") and not is_attachment:
            return self.send_error(404)

        tokens = self.headers.get_all("X-LabNote-Session", [])
        if len(tokens) != 1 or not tokens[0].isascii() or not secrets.compare_digest(tokens[0], self.server.token):
            return self.send_error(403)

        root = self.server.root
        if is_attachment:
            if self.command != "GET":
                return self.send_error(404)
            filename = path[len("/api/attachment/"):]
            with private_connection(root):
                try:
                    raw_img, mime = planner_attachments.read_attachment(root, filename)
                except FileNotFoundError:
                    return self.send_error(404)
                except ValueError as exc:
                    return self.reply(400, {"error": str(exc)})
            return self.reply(200, raw_img, mime)

        if path == "/api/upload":
            if self.command != "POST":
                return self.send_error(404)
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
            with private_connection(root):
                try:
                    meta = planner_attachments.store_image_bytes(root, raw_img, self.headers.get("X-File-Name"))
                except ValueError as exc:
                    return self.reply(400, {"error": str(exc)})
            return self.reply(200, meta)

        body = None
        if path == "/api/action":
            if self.command != "POST":
                return self.send_error(404)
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
        elif self.command != "GET":
            return self.send_error(404)

        with private_connection(root) as db:
            try:
                if path == "/api/state":
                    result = _with_meta(root, planner.state(db))
                else:
                    result = planner.handle(root, db, body)
                    if body.get("action") == "approve":
                        try:
                            vault.export(root, db)
                        except Exception:
                            result["warning"] = "正式记录已归档，但只读主页刷新失败，请稍后运行 export 重建。"
                    if isinstance(result, dict) and "plans" in result:
                        result = _with_meta(root, result)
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
        except Exception:
            self.send_error(500)

    do_POST = do_GET


def serve(home, port=0):
    root = vault.private_root(home)
    with private_connection(root):
        pass
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.root = root
    server.token = secrets.token_urlsafe(32)
    return server


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("LABNOTE_HOME") or (Path.home() / "LabNote-Private")))
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--open", action="store_true", help="Open the private workbench in the default browser.")
    args = parser.parse_args(argv)
    try:
        with serve(args.home, args.port) as server:
            url = f"http://127.0.0.1:{server.server_port}/#" + urlencode({"session": server.token})
            print(url, flush=True)
            print(f"LabNote Private Workbench ({server.root}). Press Ctrl+C to stop.", flush=True)
            if args.open:
                webbrowser.open(url)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (ValueError, OSError, sqlite3.Error, OverflowError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
