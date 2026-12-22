"""Proposal → preview → explicit approval. Only approve() writes official records."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import date
from uuid import uuid4

from model import alerts, benchling_index, references, validate, validate_outline, validate_shapes
from vault import draft_outline, load_records, now, open_drafts, packed, snapshot, verify_file


def day(value):
    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
        raise ValueError("Expected YYYY-MM-DD.")
    return value


def nonempty(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Missing {label}.")
    return value.strip()


def draft(db, key, *, active=True):
    row = db.execute("SELECT * FROM drafts WHERE id=?", (key,)).fetchone()
    if not row:
        raise ValueError(f"Unknown draft {key}.")
    result = dict(row)
    if active and result["archived_by"]:
        raise ValueError(f"{key} already archived with {result['archived_by']}.")
    for field in ("notes", "questions", "source", "proposal"):
        if result[field] is not None:
            result[field] = json.loads(result[field])
    return result


def new_draft(db, entry, when, title, questions=(), source=None):
    """Insert a draft within the caller's write transaction."""
    key = "draft-" + uuid4().hex[:12]
    when = day(when or date.today().isoformat())
    db.execute("INSERT INTO drafts VALUES(?,?,?,?,?,?,NULL,1,NULL)",
               (key, when, nonempty(title or "Quick note", "draft title"),
                packed([entry]), packed(questions), packed(source) if source else None))
    return key


def _append_entry(db, current, entry, questions):
    db.execute("""UPDATE drafts SET notes=?, questions=?, proposal=NULL, revision=revision+1
                  WHERE id=?""", (packed(current["notes"] + [entry]), packed(questions), current["id"]))


def update_outline(db, key, revision, rows):
    with db:
        db.execute("BEGIN IMMEDIATE")
        current = draft(db, key)
        if current["notes"][0].get("kind") != "protocol-template":
            raise ValueError("Select a protocol template draft.")
        if revision != current["revision"]:
            raise ValueError("The draft has changed. Read its current revision before editing.")
        validate_outline(rows, load_records(db))
        if rows == draft_outline(current["notes"]):
            raise ValueError("The template outline is unchanged.")
        entry = {"at": now(), "text": "Updated the document outline.", "outline": rows}
        _append_entry(db, current, entry, current["questions"])
    return {"draft": key, "revision": revision + 1, "outline": rows}


def jot(db, text, *, when=None, title=None, key=None, questions=(), answer=False, source=None,
        template_title=None):
    question_list = [nonempty(q, "question") for q in questions]
    entry = {"at": now(), "text": nonempty(text, "note or response")}
    if template_title is not None:
        title = nonempty(template_title, "template title")
        entry["kind"] = "protocol-template"
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not key:
            key = new_draft(db, entry, when, title, question_list, source)
        else:
            current = draft(db, key)
            if answer:
                if not current["questions"]:
                    raise ValueError("This draft has no open questions.")
                entry["answers_for"] = current["questions"]
            else:
                question_list = current["questions"] + question_list
            _append_entry(db, current, entry, question_list)
    return {"draft": key, "questions": question_list, "source": source}


def validate_proposal(proposal):
    if not isinstance(proposal, dict) or proposal.keys() - {"records", "patches", "reason", "include"}:
        raise ValueError("Expected an object containing records, patches, reason or include.")
    creates = proposal.get("records", [])
    patches = proposal.get("patches", {})
    include = proposal.get("include", [])
    if not isinstance(creates, list) or not isinstance(patches, dict) or not (creates or patches):
        raise ValueError("Provide new records or a map of patches by existing ID.")
    if not all(isinstance(uid, str) for uid in patches):
        raise ValueError("Patch keys must be record IDs.")
    if not isinstance(include, list) or not all(isinstance(k, str) for k in include):
        raise ValueError("include must be a list of other draft IDs.")
    if patches or "reason" in proposal:
        nonempty(proposal.get("reason"), "reason for change")


def _resolve_benchling(before, after, changed):
    """Resolve exact IDs in the full proposal without altering the draft or its prior records."""
    if not any("samples" in after[k] or "candidates" in after[k] for k in changed):
        return
    validate_shapes(after)
    owners = benchling_index(after)
    if not owners:
        return
    for external, (old_owner, old_candidate) in benchling_index(before).items():
        if external in owners:
            owner, candidate = owners[external]
            if (owner, candidate["id"]) != (old_owner, old_candidate["id"]):
                raise ValueError(f"Cannot reassign Benchling ID {external!r} from "
                                 f"{old_owner}/{old_candidate['id']} to {owner}/{candidate['id']}. "
                                 "Correct the existing assignment in a separate reviewed change.")
    for uid in changed:
        record = after[uid]
        if not record.get("samples"):
            continue
        rows = []
        for sample in record["samples"]:
            external = sample.get("benchling_id")
            if external in owners and "construct_id" not in sample:
                sample = {**sample, "construct_id": owners[external][0]}
            rows.append(sample)
        after[uid] = {**record, "samples": rows}


def _indexed_dates(record):
    """The master and each addressable entry can appear on different daily pages."""
    return {record["date"]} | {a["date"] for a in record.get("attempts", []) if a.get("id")}


def build_preview(root, db, key, proposal):
    validate_proposal(proposal)
    keys = [key, *proposal.get("include", [])]
    if len(set(keys)) != len(keys):
        raise ValueError("Duplicate draft in proposal.")
    drafts = [draft(db, k) for k in keys]
    for item in drafts:
        if item["questions"]:
            raise ValueError(f"Answer the open questions on {item['id']} before staging.")
        if item["id"] != key and item["proposal"]:
            raise ValueError("Cannot consume another staged proposal. Review it separately.")
    before = load_records(db)
    after = dict(before)
    changed = []
    for record in proposal.get("records", []):
        if not isinstance(record, dict):
            raise ValueError("Each new record must be a JSON object.")
        uid = nonempty(record.get("id"), "id")
        if uid in after:
            raise ValueError(f"{uid} already exists. Use patches to edit a record.")
        after[uid] = record
        changed.append(uid)
    # Carry a single outline into its version preview. Never pair multiple documents by order.
    outlines = [outline for d in drafts if (outline := draft_outline(d["notes"]))]
    if outlines:
        protocols = [uid for uid in changed if after[uid].get("kind") == "protocol"]
        if len(outlines) == len(protocols) == 1 and "outline" not in after[protocols[0]]:
            uid = protocols[0]
            after[uid] = {**after[uid], "outline": outlines[0]}
        for outline in outlines:
            if not any(after[uid].get("outline") == outline for uid in protocols):
                raise ValueError("Include the current template outline in its protocol version.")
    # Stored JSON sorts map keys. Match that order so reloading a multi-record
    # correction preserves its preview and confirmation code.
    for uid, patch in sorted(proposal.get("patches", {}).items()):
        if uid not in before or not isinstance(patch, dict) or not patch:
            raise ValueError(f"Expected a nonempty patch for an existing record: {uid}.")
        if before[uid]["kind"] == "protocol":
            raise ValueError("A protocol version is immutable. Create another version with a new ID.")
        if {"id", "kind"} & patch.keys():
            raise ValueError("Cannot change record identity or type.")
        updated = dict(before[uid])
        for field, value in patch.items():
            if value is None:
                if field not in updated:
                    raise ValueError(f"Cannot remove absent field {field}.")
                del updated[field]
            else:
                updated[field] = value
        after[uid] = updated
        changed.append(uid)
    _resolve_benchling(before, after, changed)
    for uid in proposal.get("patches", {}):
        if after[uid] == before[uid]:
            raise ValueError(f"No changes to {uid}.")
    validate(after)
    new_sources = {(after[k]["source"], after[k]["sha256"]) for k in changed
                   if after[k].get("source")}
    imports = {(d["source"]["source"], d["source"]["sha256"]) for d in drafts if d["source"]}
    known_sources = {(r["source"], r["sha256"]) for r in before.values() if r.get("source")}
    if not imports <= new_sources or new_sources - imports - known_sources:
        raise ValueError("Each imported original must be linked to its new protocol by source and sha256.")
    for relative, digest in new_sources:
        verify_file(root, relative, digest)
    managed = {path for k in changed for path in after[k].get("attachments", [])}
    for path in managed:
        match = re.fullmatch(r"attachments/([0-9a-f]{64})\.\w+", path)
        if match:
            verify_file(root, path, match[1])
    # A new or moved daily note changes automatic backlinks on the relevant
    # dates. Editing its body leaves those links in place.
    relinked = {k for k in changed if after[k]["kind"] == "daily"
                and (k not in before or before[k]["date"] != after[k]["date"])}
    affected = set()
    for records in (before, after):
        days = {d for k in changed if k in records for d in _indexed_dates(records[k])}
        daily_dates = {records[k]["date"] for k in relinked if k in records}
        for uid, record in records.items():
            refs = set(references(record))
            if uid in changed:
                affected.update(refs)
            elif (refs.intersection(changed) or (daily_dates and _indexed_dates(record) & daily_dates)
                  or (record["kind"] == "daily" and record["date"] in days)):
                affected.add(uid)
    result = {
        "draft": key, "include": keys[1:], "reason": proposal.get("reason", "First entry"),
        "changes": [{"before": before.get(k), "after": after[k]} for k in changed],
        "related_records": sorted(affected - set(changed)),
        "alerts": alerts(after),
    }
    # Recheck the entire approved state and every included draft, even after process restart.
    state = db.execute("SELECT coalesce(max(seq),0) FROM changes").fetchone()[0]
    stamp = packed([state, [(d["id"], d["revision"]) for d in drafts], result])
    result["confirmation"] = hashlib.sha256(stamp.encode()).hexdigest()[:20]
    return result


def stage_locked(root, db, key, proposal):
    """Stage a proposal within the caller's write transaction."""
    draft(db, key)
    db.execute("UPDATE drafts SET revision=revision+1 WHERE id=?", (key,))
    preview = build_preview(root, db, key, proposal)
    db.execute("UPDATE drafts SET proposal=? WHERE id=?",
               (packed({"change": proposal, "confirmation": preview["confirmation"]}), key))
    return preview


def stage(root, db, key, proposal):
    with db:
        db.execute("BEGIN IMMEDIATE")
        return stage_locked(root, db, key, proposal)


def preview(root, db, key):
    stored = draft(db, key)["proposal"]
    if not stored:
        raise ValueError("No current proposal. Stage and review a new preview.")
    result = build_preview(root, db, key, stored["change"])
    if result["confirmation"] != stored["confirmation"]:
        raise ValueError("Records or included notes have changed. Re-stage and review before approval.")
    return result


def approve(root, db, key, confirmation):
    with db:
        db.execute("BEGIN IMMEDIATE")
        result = preview(root, db, key)
        if result["confirmation"] != confirmation:
            raise ValueError("Confirmation does not match this preview. No records changed.")
        backup = snapshot(root)
        at = now()
        ids = []
        for change in result["changes"]:
            record = change["after"]
            uid = record["id"]
            ids.append(uid)
            body = packed(record)
            old = packed(change["before"]) if change["before"] else None
            db.execute("""INSERT INTO records VALUES (?,?)
                          ON CONFLICT(id) DO UPDATE SET body=excluded.body""", (uid, body))
            db.execute("INSERT INTO changes(draft,id,at,reason,before,after) VALUES(?,?,?,?,?,?)",
                       (key, uid, at, result["reason"], old, body))
        db.executemany("UPDATE drafts SET archived_by=? WHERE id=?",
                       [(key, k) for k in [key, *result["include"]]])
    return {"approved": ids, "draft": key, "backup": backup, "at": at}


def history(db, uid):
    entries = []
    for row in db.execute("SELECT * FROM changes WHERE id=? ORDER BY seq", (uid,)):
        entries.append({**dict(row), "before": json.loads(row["before"]) if row["before"] else None,
                        "after": json.loads(row["after"])})
    if not entries:
        raise ValueError(f"Unknown record {uid}.")
    return entries


def agenda(db, when):
    records = load_records(db)
    tasks = sorted((r for r in records.values() if r["kind"] == "task"),
                   key=lambda r: (r["date"], r.get("start", "24:00"), r["id"]))
    pending = [r for r in tasks if r["status"] in ("planned", "deferred")]
    # The first audit entry fixes insertion order even after later corrections.
    created = {row["id"]: row["seq"] for row in
               db.execute("SELECT id,seq FROM changes WHERE before IS NULL")}
    observations = {}
    parents = set()
    for rec in records.values():
        if rec["date"] > when:
            continue
        if rec["kind"] == "observation":
            cid = rec["culture_id"]
            if rec["date"] >= records[cid]["date"]:
                observations.setdefault(cid, {}).setdefault(rec["date"], []).append(rec)
        elif rec["kind"] == "culture" and rec.get("parent_id"):
            parents.add(rec["parent_id"])
    branches = []
    for k, r in records.items():
        if (r["kind"] != "culture" or r["date"] > when or k in parents
                or r["event"] in ("end", "transfer", "freeze")):
            continue
        # Keep each observation intact. A next action has no implied due date.
        days = observations.get(k)
        latest = days[max(days)] if days else []
        latest.sort(key=lambda obs: created[obs["id"]])
        branches.append({"culture": r, "latest_observations": latest,
                         "latest_observation": latest[-1] if latest else None})
    attempts = [{"construct_id": r["id"], "title": r["title"], "attempt": a}
                for r in records.values() for a in r.get("attempts", [])
                if a.get("id") and a["date"] == when]
    return {"date": when, "active_cultures": branches, "construct_attempts": attempts,
            "today": [r for r in tasks if r["date"] == when],
            "overdue": [r for r in pending if r["date"] < when],
            "upcoming": [r for r in pending if r["date"] > when],
            "alerts": alerts(records), "drafts": open_drafts(db),
            "daily": next((r for r in records.values()
                           if r["kind"] == "daily" and r["date"] == when), None)}
