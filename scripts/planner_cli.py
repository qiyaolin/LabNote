"""Deterministic CLI for AI-assisted modular experiment planning (Skill + Code bridge).

Works against either an initialized Private Notebook (default: --home / LABNOTE_HOME / ~/LabNote-Private)
or the isolated Planner Demo (--demo). All private plan payloads are read from stdin, never command args.
AI can create/update drafts and record confirmed bench facts, but CANNOT auto-publish plans or bypass approval.
"""
from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
from datetime import date
import json
import os
from pathlib import Path
import sys
from uuid import uuid4

import journal
import planner
import planner_demo
import planner_private
import planner_workbench
import snapgene_parser
import vault


@contextmanager
def open_notebook(home: Path | None, is_demo: bool):
    if is_demo:
        root = planner_demo.prepare(home or (Path.home() / "LabNote-Planner-Demo"))
        with closing(planner_demo.open_demo(root)) as db:
            yield root, db, True
    else:
        target = home or Path(os.environ.get("LABNOTE_HOME") or (Path.home() / "LabNote-Private"))
        root = vault.private_root(target)
        with planner_private.private_connection(root) as db:
            yield root, db, False


def _read_stdin_json():
    raw = sys.stdin.read()
    if not raw.strip():
        raise ValueError("Expected JSON input on stdin.")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object on stdin.")
    return data


def _plan_summary(p: dict) -> dict:
    if p.get("kind") == "modular":
        return {
            "id": p["id"],
            "kind": "modular",
            "title": p["title"],
            "status": p["status"],
            "revision": p["revision"],
            "constructs": [c["name"] for c in p["objects"]["constructs"]],
            "modules": [{"id": m["id"], "type": m["type"], "title": m["title"], "day": m.get("day")} for m in p["modules"]],
        }
    return {
        "id": p["id"],
        "kind": p.get("kind", "flat"),
        "title": p["title"],
        "status": p["status"],
        "revision": p["revision"],
    }


def _compute_bundle(p: dict) -> dict:
    if p.get("kind") != "modular":
        return {}
    out = {"pcr": [], "thermocycler": [], "digestions": [], "diagnosticDigests": [], "assemblies": []}
    for m in p["modules"]:
        t = m["type"]
        if t == "pcr_setup":
            out["pcr"].append({"moduleId": m["id"], "title": m["title"], "groups": planner_workbench.compute_pcr_groups(p, m)})
        elif t == "thermocycler":
            out["thermocycler"].append({"moduleId": m["id"], "title": m["title"], "blocks": planner_workbench.compute_thermocycler_blocks(p, m)})
        elif t == "digestion":
            if m["config"].get("purpose") == "diagnostic":
                out["diagnosticDigests"].append({"moduleId": m["id"], "title": m["title"], "digest": planner_workbench.compute_diagnostic_digest(p, m)})
            else:
                out["digestions"].append({"moduleId": m["id"], "title": m["title"], "items": planner_workbench.compute_digestions(p)})
        elif t == "assembly":
            out["assemblies"].append({"moduleId": m["id"], "title": m["title"], "reactions": planner_workbench.compute_assemblies(p, m)})
    return out


def _today_view(plans: list[dict], day: str) -> dict:
    scheduled, overdue, holdoff = [], [], []
    for p in plans:
        if p.get("kind") != "modular" or p.get("status") != "active":
            continue
        for m in p["modules"]:
            done_map = m["exec"].get("done", {})
            done_count = sum(1 for d in done_map.values() if d and d <= day)
            expected = planner_workbench._expected_item_ids(p, m)
            entry = {
                "planId": p["id"],
                "planTitle": p["title"],
                "moduleId": m["id"],
                "moduleType": m["type"],
                "moduleTitle": m["title"],
                "day": m.get("day"),
                "originalDay": m.get("originalDay"),
                "confirmed": done_count,
                "total": len(expected),
                "constructs": [c["name"] for c in p["objects"]["constructs"]],
            }
            if m.get("day") == day:
                scheduled.append(entry)
            elif m.get("day") and m["day"] < day and done_count < len(expected):
                overdue.append(entry)
            elif not m.get("day") and done_count < len(expected):
                holdoff.append(entry)
    return {"date": day, "today": scheduled, "overdue": overdue, "holdoff": holdoff}


def build_cli():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--home", type=Path, help="Absolute notebook path (default: LABNOTE_HOME or ~/LabNote-Private)")
    p.add_argument("--demo", action="store_true", help="Operate on the isolated LabNote-Planner-Demo instead of private vault")
    sub = p.add_subparsers(dest="cmd", required=True)

    pd = sub.add_parser("parse-dna", help="Read-only local SnapGene .dna parser (does not open any notebook)")
    pd.add_argument("paths", nargs="+", type=Path)

    sub.add_parser("list", help="List saved plans")

    g = sub.add_parser("get", help="Read one plan and its live biochemical calculations")
    g.add_argument("id")

    td = sub.add_parser("today", help="List executable modular bench work for a local date")
    td.add_argument("--date", type=journal.day, default=date.today().isoformat())

    sub.add_parser("draft", help="Create or update a draft modular plan from JSON stdin (cannot auto-publish)")

    up = sub.add_parser("update", help="Update bench execution facts on an active modular plan from JSON stdin")
    up.add_argument("id")

    rv = sub.add_parser("review", help="Preview or stage daily English note from active plans")
    rv.add_argument("--date", type=journal.day, default=date.today().isoformat())
    rv.add_argument("--stage", action="store_true", help="Stage preview and return confirmation code")
    rv.add_argument("--reason", default="", help="English reason when correcting an already archived daily note")

    ap = sub.add_parser("approve", help="Commit the exact user-confirmed daily English note preview")
    ap.add_argument("draft")
    ap.add_argument("--confirm", required=True)
    return p


def main(argv=None):
    args = build_cli().parse_args(argv)
    try:
        if args.cmd == "parse-dna":
            result = {"files": [snapgene_parser.parse_dna_file(p) for p in args.paths]}
        else:
            with open_notebook(args.home, args.demo) as (root, db, is_demo):
                if args.cmd == "list":
                    st = planner.state(db)
                    result = {"mode": "demo" if is_demo else "private", "plans": [_plan_summary(p) for p in st["plans"]]}
                elif args.cmd == "get":
                    st = planner.state(db)
                    found = next((p for p in st["plans"] if p["id"] == args.id), None)
                    if not found:
                        raise ValueError(f"Unknown plan {args.id}.")
                    result = {"mode": "demo" if is_demo else "private", "plan": found, "computed": _compute_bundle(found)}
                elif args.cmd == "today":
                    st = planner.state(db)
                    result = {"mode": "demo" if is_demo else "private", **_today_view(st["plans"], args.date)}
                elif args.cmd == "draft":
                    payload = _read_stdin_json()
                    plan_body = payload.get("plan", payload)
                    if plan_body.get("kind") != "modular":
                        raise ValueError("planner_cli draft requires a modular plan (kind='modular').")
                    rev = payload.get("rev", plan_body.get("revision", 0))
                    st = planner.handle(root, db, {
                        "action": "save", "op": payload.get("op") or uuid4().hex, "rev": rev, "plan": plan_body,
                    })
                    saved = next(p for p in st["plans"] if p["id"] == plan_body["id"])
                    result = {
                        "mode": "demo" if is_demo else "private",
                        "saved": _plan_summary(saved),
                        "computed": _compute_bundle(saved),
                        "nextStep": "Open the workbench in browser to review visually and finalize (publish).",
                    }
                elif args.cmd == "update":
                    payload = _read_stdin_json()
                    plan_body = payload.get("plan", payload)
                    if plan_body.get("id") != args.id:
                        raise ValueError("Plan ID in JSON does not match command argument.")
                    rev = payload.get("rev", plan_body.get("revision"))
                    st = planner.handle(root, db, {
                        "action": "workbench_update",
                        "op": payload.get("op") or uuid4().hex,
                        "rev": rev,
                        "plan": plan_body,
                        "summary": payload.get("summary", "AI-assisted bench update"),
                    })
                    updated = next(p for p in st["plans"] if p["id"] == args.id)
                    result = {
                        "mode": "demo" if is_demo else "private",
                        "updated": _plan_summary(updated),
                        "computed": _compute_bundle(updated),
                    }
                elif args.cmd == "review":
                    result = planner.handle(root, db, {
                        "action": "stage" if args.stage else "note",
                        "day": args.date,
                        "reason": args.reason,
                    })
                elif args.cmd == "approve":
                    st = planner.handle(root, db, {
                        "action": "approve", "draft": args.draft, "confirmation": args.confirm,
                    })
                    warning = None
                    if not is_demo:
                        try:
                            vault.export(root, db)
                        except Exception:
                            warning = "Approved and committed, but export failed. Run labnote.py export."
                    result = {"approved": True, "archives": len(st["archives"]), "warning": warning}
                else:
                    raise ValueError(f"Unknown command {args.cmd}")
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
