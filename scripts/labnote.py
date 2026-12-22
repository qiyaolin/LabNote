#!/usr/bin/env python3
"""LabNote CLI. Call from the repository root. See README.md for conversation flow."""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

import annotation_archive
import imports
import journal
from model import ARRAY_FIELDS, FIELDS, REQUIRED, ROW_FIELDS, benchling_index, references
from vault import (REPO, atomic_write, connect, export, load_records, local,
                   open_drafts, private_root, snapshot, store_file)


def cli():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--home",
                   help="Absolute directory outside any Git checkout. Default: ~/LabNote-Private")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init", help="Initialize a new or empty private directory").add_argument(
        "--confirm", required=True, action="store_true", help="The user has confirmed this directory")
    demo = sub.add_parser("demo", help="Build a new example notebook in an explicitly specified --home")
    demo.add_argument("--date", type=journal.day, help="Demo reference date (default: local today)")
    schema = sub.add_parser("schema", help="Show field names and types without opening a notebook")
    schema.add_argument("kind", choices=sorted(FIELDS), nargs="?")
    agenda = sub.add_parser("today", help="Read scheduled, overdue, upcoming and draft work")
    agenda.add_argument("--date", type=journal.day)
    listing = sub.add_parser("list", help="Index approved records and open drafts")
    listing.add_argument("--kind", choices=sorted(FIELDS))
    listing.add_argument("--date", type=journal.day)
    listing.add_argument("--search", help="Case-insensitive literal search")
    for cmd, description in [("get", "Read a draft or a full official record and links"),
                             ("history", "Show the complete audit history for one record"),
                             ("preview", "Recheck and read a staged draft before approval"),
                             ("stage", "Validate a proposal from JSON stdin or --file"),
                             ("approve", "Commit the exact preview the user has approved")]:
        s = sub.add_parser(cmd, help=description)
        s.add_argument("id")
        if cmd == "get":
            s.add_argument("--benchling", action="store_true",
                           help="Look up one registered item by exact Benchling ID in the local archive")
        if cmd == "stage":
            s.add_argument("--file", type=Path)
        if cmd == "approve":
            s.add_argument("--confirm", required=True, help="Confirmation code from the reviewed preview")
    for cmd in ("jot", "resolve"):
        s = sub.add_parser(cmd, help="Save raw text" if cmd == "jot" else "Save answers to all pending questions")
        if cmd == "jot":
            choice = s.add_mutually_exclusive_group()
            choice.add_argument("--draft", help="Append to this open draft, replacing any staged preview")
            choice.add_argument("--title", help="New draft label, without raw private details")
            choice.add_argument("--protocol-template", metavar="TITLE",
                                help="Start a working template in the Protocol Library with this display title")
            s.add_argument("--date", type=journal.day)
        else:
            s.add_argument("id", help="Open draft")
        s.add_argument("--text", help="Defaults to stdin, preferred for private text")
        s.add_argument("--question", action="append", default=[], help="Open issue that blocks staging")
    outline = sub.add_parser("outline", help="Update the visible document outline of a template draft from JSON stdin")
    outline.add_argument("id", help="Open template draft ID")
    outline.add_argument("--revision", required=True, type=int, help="Current draft revision returned by get")
    ingest = sub.add_parser("ingest", help="Archive a local protocol and draft its untrusted extracted text")
    ingest.add_argument("path", type=Path)
    ingest.add_argument("--date", type=journal.day)
    sub.add_parser("attach", help="Copy an authorized file and return its relative path").add_argument("path", type=Path)
    annotation = sub.add_parser("annotation", help="Stage a WB annotation project and labeled PNG for review")
    annotation.add_argument("id", help="Existing WB run ID")
    annotation.add_argument("--project", required=True, type=Path)
    annotation.add_argument("--png", required=True, action="append", type=Path,
                            help="Labeled PNG. Repeat to review whole gel and cropped panel together.")
    sub.add_parser("backup", help="Save a verified database snapshot in backups/")
    sub.add_parser("export", help="Rebuild the private dashboard and Markdown views")
    return p


def schema(kind):
    def describe(name, key):
        if key in ("step", "version"):
            return "positive integer"
        if key in ROW_FIELDS and not (name == "protocol" and key == "steps"):
            return [{k: describe("nested", k) for k in ROW_FIELDS[key]}]
        return ["text"] if key in ARRAY_FIELDS else "text"
    return {k: {"required": REQUIRED[k], "fields": {f: describe(k, f) for f in FIELDS[k]}}
            for k in FIELDS if not kind or k == kind}


def seed(root, db, today):
    examples = REPO / "examples"
    offset = (date.fromisoformat(today) - date(2026, 12, 14)).days

    def shift(match):
        return (date.fromisoformat(match[0]) + timedelta(days=offset)).isoformat()

    records = json.loads(re.sub(r"\b2026-\d\d-\d\d\b", shift,
                                 (examples / "demo.json").read_text(encoding="utf-8")))
    atomic_write(local(root, "attachments/demo-gel.svg"), (examples / "demo-gel.svg").read_bytes())
    with db:
        db.execute("INSERT INTO config VALUES ('demo_date', ?)", (today,))
    key = journal.jot(db, "Built-in fictional data only.", when=today, title="Demo dataset")["draft"]
    preview = journal.stage(root, db, key, {"records": records})
    journal.approve(root, db, key, preview["confirmation"])
    journal.jot(db, "Review the image labels.", when=today, title="Image labels",
                questions=["Which alias belongs to field F03 on IMG-02?"])
    return {"demo": True, "date": today, "records": len(records)}


def registered_item(records, key):
    """Only explicit sample references identify the same physical item."""
    match = benchling_index(records).get(key)
    if not match:
        raise ValueError(f"Unknown local Benchling ID {key!r}.")
    owner, candidate = match
    master = records[owner]
    attempt = next((a for a in master.get("attempts", [])
                    if a.get("id") and a["id"] == candidate.get("attempt_id")), None)
    uses = [{"id": r["id"], "date": r["date"], "title": r["title"],
             "position": sample["position"], "sample": sample["sample"]}
            for r in records.values() if r["kind"] == "run"
            for sample in r.get("samples", []) if sample.get("benchling_id") == key]
    return {"construct_id": owner, "title": master["title"], "attempt": attempt,
            "candidate": candidate, "referenced_by": sorted(uses, key=lambda s: (s["date"], s["id"]))}


def read_records(db, args):
    records = load_records(db)
    if args.cmd == "get":
        key = args.id
        if args.benchling:
            return registered_item(records, key)
        if key.startswith("draft-"):
            return journal.draft(db, key, active=False)
        if key not in records:
            raise ValueError(f"Unknown ID {key}.")
        return {"record": records[key], "references": references(records[key]),
                "referenced_by": [k for k, r in records.items() if key in references(r)]}
    rows = []
    for r in records.values():
        if args.kind and args.kind != r["kind"] or args.date and args.date != r["date"]:
            continue
        if args.search and args.search.casefold() not in json.dumps(r, ensure_ascii=False).casefold():
            continue
        rows.append({field: r[field] for field in ("id", "date", "kind", "title", "status") if field in r})
    return {"records": sorted(rows, key=lambda r: (r["date"], r["id"])), "drafts": open_drafts(db)}


def unique_object(pairs):
    obj = {}
    for k, v in pairs:
        if k in obj:
            raise ValueError(f"Duplicate JSON key: {k}")
        obj[k] = v
    return obj


def dispatch(args):
    if args.cmd == "schema":
        return schema(args.kind)
    cmd = args.cmd
    today = date.today().isoformat()
    if cmd == "demo" and not args.home:
        raise ValueError("Pass --home explicitly. A demo must use its own new, empty folder.")
    root = private_root(args.home or os.environ.get("LABNOTE_HOME") or Path.home() / "LabNote-Private")
    with closing(connect(root, create=cmd in ("init", "demo"), demo=cmd == "demo")) as db:
        anchor = db.execute("SELECT value FROM config WHERE key='demo_date'").fetchone()
        if anchor:
            today = anchor[0]
        if cmd == "init":
            result = {"initialized": str(root)}
        elif cmd == "demo":
            today = args.date or today
            result = seed(root, db, today)
        elif cmd == "today":
            return journal.agenda(db, args.date or today)
        elif cmd in ("get", "list"):
            return read_records(db, args)
        elif cmd == "history":
            return journal.history(db, args.id)
        elif cmd == "backup":
            return {"backup": snapshot(root)}
        elif cmd == "attach":
            return store_file(root, args.path.expanduser())
        elif cmd == "annotation":
            result = annotation_archive.stage(
                root, db, args.id, args.project.expanduser(), [p.expanduser() for p in args.png],
                when=today, unique_object=unique_object)
        elif cmd == "ingest":
            path = args.path.expanduser()
            # Extract only from a private snapshot, never execute source content.
            if path.suffix.lower() not in (".pdf", ".docx", ".txt", ".md", ".markdown"):
                raise ValueError("Expected .docx, .pdf, .txt or .md. Convert legacy .doc first.")
            origin = store_file(root, path, original=True)
            text = imports.extract(local(root, origin["source"]))
            result = journal.jot(db, text, title="Protocol review", source=origin, when=args.date,
                                 questions=["Has the extracted text been checked against the original?"])
        elif cmd == "jot":
            if args.draft and args.date:
                raise ValueError("An appended note inherits the draft date.")
            result = journal.jot(db, args.text or sys.stdin.read(), key=args.draft,
                                 when=args.date, title=args.title, questions=args.question,
                                 template_title=args.protocol_template)
        elif cmd == "resolve":
            result = journal.jot(db, args.text or sys.stdin.read(), key=args.id, answer=True,
                                 questions=args.question)
        elif cmd == "outline":
            rows = json.load(sys.stdin, object_pairs_hook=unique_object)
            result = journal.update_outline(db, args.id, args.revision, rows)
        elif cmd == "stage":
            raw = args.file.read_text(encoding="utf-8-sig") if args.file else sys.stdin.read()
            proposal = json.loads(raw, object_pairs_hook=unique_object)
            result = journal.stage(root, db, args.id, proposal)
        elif cmd == "preview":
            return {**journal.preview(root, db, args.id), "dashboard": str(root / "dashboard/index.html")}
        elif cmd == "approve":
            result = journal.approve(root, db, args.id, args.confirm)
        elif cmd == "export":
            result = {}
        else:
            raise ValueError("Unknown command")
        try:
            result["dashboard"] = export(root, db, today)
        except (OSError, ValueError, sqlite3.Error) as exc:
            if cmd == "export":
                raise
            result["warning"] = f"Saved. Export failed: {exc}. Fix the cause and run export, do not resubmit."
        return result


def main():
    if os.name != "nt":
        os.umask(0o077)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    try:
        result = dispatch(cli().parse_args())
    except (ValueError, OSError, OverflowError, sqlite3.Error) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
