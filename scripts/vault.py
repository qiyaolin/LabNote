"""Private filesystem boundary, database bootstrapping and rebuildable exports."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import sqlite3
import tempfile
from datetime import date, datetime, timezone
from uuid import uuid4

import markdown
from model import alerts, references, validate

REPO = Path(__file__).resolve().parents[1]
FOLDERS = ("drafts", "backups", "attachments", "protocols/originals",
           "daily", "experiments", "dashboard")
VIEWS = ("daily", "experiments", "dashboard")
SCHEMA = """
CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE records (id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE drafts (
    id TEXT PRIMARY KEY, day TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL,
    questions TEXT NOT NULL, source TEXT, proposal TEXT, revision INTEGER NOT NULL,
    archived_by TEXT
);
CREATE TABLE changes (
    seq INTEGER PRIMARY KEY, draft TEXT NOT NULL, id TEXT NOT NULL,
    at TEXT NOT NULL, reason TEXT NOT NULL, before TEXT, after TEXT NOT NULL
);
PRAGMA user_version = 1;
"""


def packed(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def private_root(value) -> Path:
    raw = Path(value).expanduser()
    if not raw.is_absolute():
        raise ValueError("Choose an absolute private folder outside the project.")
    root = raw.resolve()
    if root == Path.home().resolve() or root == root.parent:
        raise ValueError("Choose a dedicated subfolder for LabNote.")
    for folder in (root, *root.parents):
        if folder == REPO or (folder / ".git").exists() or (folder / ".git").is_symlink():
            raise ValueError("Private records must be outside LabNote and all Git worktrees.")
    return root


def local(root: Path, relative: str) -> Path:
    """Reject redirected output folders, even if a symlink was added after init."""
    path = root / relative
    if (not path.is_relative_to(root) or ".." in path.parts
            or path.resolve() != path or path.is_symlink()):
        raise ValueError(f"Unsafe or redirected private path: {relative}")
    return path


def atomic_write(path: Path, content: bytes):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        tmp = Path(temp.name)
        try:
            temp.write(content)
            temp.flush()
        except BaseException:
            temp.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def connect(root: Path, *, create=False, demo=False) -> sqlite3.Connection:
    path = local(root, "labnote.db")
    if create:
        if root.exists() and (not root.is_dir() or any(root.iterdir())):
            raise ValueError("Initialization requires a new or empty private directory.")
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        if os.name != "nt":
            root.chmod(0o700)
        for folder in FOLDERS:
            local(root, folder).mkdir(mode=0o700, parents=True, exist_ok=True)
        # Do not race another init or overwrite an existing database.
        path.touch(mode=0o600, exist_ok=False)
    for folder in FOLDERS:
        local(root, folder)
    if not path.is_file():
        raise ValueError("No notebook here. Confirm the private location and run init first.")
    db = sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        if create:
            db.executescript(SCHEMA)
            db.execute("INSERT INTO config VALUES ('demo', ?)", ("1" if demo else "0",))
            db.commit()
        if db.execute("PRAGMA user_version").fetchone()[0] != 1:
            raise ValueError("Unknown LabNote database version. Do not overwrite this folder.")
        for folder in FOLDERS:
            if folder not in VIEWS and not local(root, folder).is_dir():
                raise ValueError(f"Private folder missing: {folder}. Check your notebook location.")
        return db
    except BaseException:
        db.close()
        raise


def snapshot(root: Path) -> str:
    """Snapshot committed state from a second connection while the writer holds RESERVED."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")
    path = local(root, f"backups/{stamp}-{uuid4().hex[:10]}.db")
    path.touch(mode=0o600, exist_ok=False)
    reader = sqlite3.connect(local(root, "labnote.db").as_uri() + "?mode=ro", uri=True)
    try:
        target = sqlite3.connect(path)
        try:
            reader.backup(target)
            if target.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("Backup failed verification.")
        finally:
            target.close()
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    finally:
        reader.close()
    return str(path)


def store_file(root: Path, path: Path, *, original=False) -> dict:
    """Archive immutable local files. An identical file can be reused."""
    if not path.is_file():
        raise ValueError("Expected a readable local file.")
    suffix = path.suffix.lower()
    if not suffix[1:].isalnum() or len(suffix) > 16:
        suffix = ".bin"
    folder = "protocols/originals" if original else "attachments"
    with tempfile.NamedTemporaryFile(dir=local(root, folder), delete=False) as temp:
        tmp = Path(temp.name)
        digest = hashlib.sha256()
        try:
            with path.open("rb") as reader:
                for chunk in iter(lambda: reader.read(1024 * 1024), b""):
                    temp.write(chunk)
                    digest.update(chunk)
        except BaseException:
            temp.close()
            tmp.unlink(missing_ok=True)
            raise
    sha = digest.hexdigest()
    relative = f"{folder}/{sha}{suffix}"
    try:
        target = local(root, relative)
        if target.exists():
            verify_file(root, relative, sha)
        else:
            os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)
    return {"source": relative, "sha256": sha, "original_name": path.name}


def verify_file(root, relative, sha):
    digest = hashlib.sha256()
    with local(root, relative).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != sha:
        raise ValueError(f"Archived file checksum mismatch: {relative}")


def load_records(db):
    return {row["id"]: json.loads(row["body"]) for row in
            db.execute("SELECT * FROM records ORDER BY id")}


def draft_outline(notes):
    """Only an explicitly submitted outline is visible outside the draft."""
    if notes[0].get("kind") == "protocol-template":
        return next((n["outline"] for n in reversed(notes) if "outline" in n), None)


def open_drafts(db):
    drafts = []
    for r in db.execute("""SELECT id, day, title, questions, proposal IS NOT NULL AS staged, notes
                           FROM drafts WHERE archived_by IS NULL ORDER BY rowid"""):
        notes = json.loads(r["notes"])
        item = {"id": r["id"], "date": r["day"], "title": r["title"], "kind": notes[0].get("kind"),
                "questions": json.loads(r["questions"]), "staged": bool(r["staged"])}
        outline = draft_outline(notes)
        if outline:
            item["outline"] = outline
        drafts.append(item)
    return drafts


def annotation_page():
    """Build a standalone offline editor, independent of any notebook records."""
    scripts = REPO / "scripts"
    template = (scripts / "annotation.html").read_text(encoding="utf-8")
    marker = "__WB_TIFF__"
    if template.count(marker) != 1:
        raise ValueError(f"Missing or duplicate {marker} in annotation template.")
    return template.replace(marker, (scripts / "wb_tiff.js").read_text(encoding="utf-8"))


def export(root, db, today=None):
    """Serialize under the same writer lock as any other dashboard refresh."""
    with db:
        db.execute("BEGIN IMMEDIATE")
        for folder in VIEWS:
            local(root, folder).mkdir(mode=0o700, exist_ok=True)
        records = load_records(db)
        validate(records)
        drafts = open_drafts(db)
        demo = db.execute("SELECT value FROM config WHERE key='demo'").fetchone()[0] == "1"
        payload = dict(today=today or date.today().isoformat(), demo=demo,
                       records=list(records.values()), drafts=drafts,
                       refs={k: references(v) for k, v in records.items()}, alerts=alerts(records))
        template = (REPO / "scripts" / "dashboard.html").read_text(encoding="utf-8")
        for module in ("culture", "records"):
            for ext in ("css", "js"):
                marker = f"__{module.upper()}_{ext.upper()}__"
                if template.count(marker) != 1:
                    raise ValueError(f"Missing or duplicate {marker} in dashboard template.")
                source = REPO / "scripts" / f"{module}.{ext}"
                template = template.replace(marker, source.read_text(encoding="utf-8"))
        if template.count("__LABNOTE_DATA__") != 1:
            raise ValueError("Dashboard template invalid.")
        safe_json = (packed(payload).replace("&", r"\u0026").replace("<", r"\u003c")
                     .replace(">", r"\u003e").replace("\u2028", r"\u2028").replace("\u2029", r"\u2029"))
        files = markdown.render(records)
        # A correction can move a daily page. Retire that exact generated path,
        # without leaving outdated scientific claims in a second copy.
        for row in db.execute("SELECT id,before FROM changes WHERE before IS NOT NULL ORDER BY seq DESC"):
            latest = records[row["id"]]
            if latest["kind"] == "daily":
                previous = json.loads(row["before"])["date"]
                new_date = latest["date"]
                files.setdefault(f"daily/{previous}.md",
                                 f"# Date corrected\n\n[Open {new_date}]({new_date}.md)\n")
        files["dashboard/annotation.html"] = annotation_page()
        files["dashboard/index.html"] = template.replace("__LABNOTE_DATA__", safe_json)
        for name, text in files.items():
            output = local(root, name)
            encoded = text.encode("utf-8")
            if not output.exists() or output.read_bytes() != encoded:
                atomic_write(output, encoded)
    return str(local(root, "dashboard/index.html"))
