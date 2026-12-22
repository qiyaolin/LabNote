"""Render each day's facts and bind approval to the exact reviewed source rows."""
from __future__ import annotations

import json
from collections import Counter

import journal
import planner_workbench
from vault import now, packed


def _sources(plans, day):
    result = []
    for plan in plans:
        if plan["status"] != "active" or plan.get("kind") == "modular":
            continue
        subjects = {s["id"]: s for s in plan["subjects"]}
        sheets = {item["id"]: item for item in plan["items"]}
        values = {(t["id"], r["subject"]): r for t in plan["items"] for r in t["rows"]}
        for item in plan["items"]:
            rows = []
            for row in item["rows"]:
                if day not in (row["originalDay"], row["day"], row["doneDay"],
                               row["valueDay"] if row["value"] else None):
                    continue
                snapshot = dict(row, subject=subjects[row["subject"]])
                if row["valueDay"] and row["valueDay"] > day:
                    snapshot.update(value="", valueDay=None)
                if row["doneDay"] and row["doneDay"] > day:
                    snapshot.update(doneDay=None, adopted=None)
                if item.get("link"):
                    source = sheets[item["link"]]
                    data = values[(source["id"], row["subject"])]
                    ref = dict(subject=row["subject"], item=source["id"], title=source["title"],
                               unit=source["unit"], value="", valueDay=None)
                    if data["value"] and data["valueDay"] <= day:
                        ref.update(value=data["value"], valueDay=data["valueDay"])
                    elif data["repeat"]:
                        ref["kind"] = "repeat"
                    elif data.get("known"):
                        ref.update(kind="known", value=data["known"])
                    snapshot["reference"] = ref
                rows.append(snapshot)
            if rows:
                entry = dict(item, rows=rows, plan=plan["id"], project=plan["title"])
                if "origin" in item:
                    entry["protocol"] = {k: item["origin"][k] for k in ("id", "version", "title")}
                elif "protocol" in plan and plan.get("kind") != "cloning":
                    entry["protocol"] = plan["protocol"]
                if "plate" in plan:
                    entry["plate"] = plan["plate"]
                result.append(entry)
    result.extend(planner_workbench.collect_day_sources(plans, day))
    return result


def _note(sources, day):
    record = dict(id="DAY-"+day.replace("-", ""), kind="daily", date=day,
                  title="Daily note · "+day, plan=[], completed=[], data=[], pending=[])
    legacy = [item for item in sources if item.get("kind") != "modular"]
    modular_plans = [item["planBody"] for item in sources if item.get("kind") == "modular"]
    headings = Counter((item["project"], item["title"]) for item in legacy)
    for item in legacy:
        prefix = f"{item['project']} / {item['title']}"
        if headings[item["project"], item["title"]] > 1:
            prefix += f" [{item['plan']} / {item['id']}]"
        template = f"{item['template']} v{item['templateVersion']}"
        if "protocol" in item:
            protocol = item["protocol"]
            if "origin" in item and item["origin"]["moduleTitle"] != item["title"]:
                template = f"{item['origin']['moduleTitle']} / {template}"
            template = f"{protocol['title']} v{protocol['version']} / {template}"
        if item["template"] == "imaging":
            template += ", glass-bottom 96-well plate"
        # A record entered outside the scheduled day has no plan line carrying its source.
        if "origin" in item and not any(day in (r["day"], r["originalDay"]) for r in item["rows"]):
            prefix += f" ({template})"
        names = Counter(r["subject"]["name"] for r in item["rows"])
        schedule = []
        for r in item["rows"]:
            person = r["subject"]
            who = person["name"]
            if "design" in person:
                design = person["design"]
                if names[who] > 1:
                    who += f" [{design['design_id']}]"
                if design["label"]:
                    who += f" (design {design['label']})"
            elif names[who] > 1:
                who += f" [{person['id']}]"
            ref = f"{prefix} · {who}"
            if r["day"] == day or r["originalDay"] == day:
                entry = who + (" (remeasurement)" if r["repeat"] else "")
                if r.get("known"):
                    entry += f" (prior record {r['known']} {item['unit']})"
                if r["originalDay"] != r["day"]:
                    entry += (f" (originally {r['originalDay'] or 'undated'}, "
                              f"now {r['day'] or 'undated'})")
                schedule.append(entry)
            if r["value"] and r["valueDay"] == day:
                origin = f" ({person['source']})" if person["source"] else ""
                unit = " "+item["unit"] if item["unit"] else ""
                record["data"].append(f"{ref} — {r['value']}{unit}{origin}")
            linked = r.get("reference")
            if linked and (r["day"] == day or r["doneDay"] == day):
                if linked["value"]:
                    origin = "prior record" if linked.get("kind") == "known" else linked["valueDay"]
                    value = f"{linked['value']} {linked['unit']}".strip() + f" ({origin})"
                else:
                    value = "remeasurement pending" if linked.get("kind") == "repeat" else "no entry available"
                record["data"].append(f"{ref} — Reference from {linked['title']}: {value}.")
            if r["doneDay"] == day:
                text = f"{ref} — Confirmed under plan v{r['adopted']}."
                if r["day"] != day:
                    text += f" Scheduled for {r['day'] or 'no fixed date'}."
                if r["value"] and r["valueDay"] != day:
                    text += f" See entry dated {r['valueDay']}."
                record["completed"].append(text)
            elif r["day"] == day and (not r["doneDay"] or r["doneDay"] > day):
                record["pending"].append(f"{ref} — Completion unconfirmed.")
        if schedule:
            participants = [r["subject"]["name"] for r in item["rows"]
                            if day in (r["originalDay"], r["day"])]
            description = item["notes"].replace("{subjects}", ", ".join(participants))
            note = f" · {description}" if description else ""
            record["plan"].append(f"{prefix} ({template}) — "+", ".join(schedule)+note)
    if modular_plans:
        planner_workbench.append_english_note(record, modular_plans, day)
    return record


def archives(db):
    return [dict(record=json.loads(row["after"]), at=row["at"], reason=row["reason"],
                 sources=json.loads(row["sources"])) for row in db.execute(
        """SELECT c.after,c.at,c.reason,r.sources FROM changes c
           JOIN planner_reviews r ON r.draft=c.draft ORDER BY c.seq DESC""")]


def invalidate(db, plans):
    # Part of the edit transaction. journal.approve checks the proposal again under
    # its own write lock, including when another tab submits an older preview.
    pending = db.execute("""SELECT r.* FROM planner_reviews r JOIN drafts d ON d.id=r.draft
                            WHERE d.archived_by IS NULL AND d.proposal IS NOT NULL""").fetchall()
    for row in pending:
        if row["sources"] != packed(_sources(plans, row["day"])):
            db.execute("UPDATE drafts SET proposal=NULL, revision=revision+1 WHERE id=?",
                       (row["draft"],))


def review(root, db, plans, day, stage, reason):
    sources = _sources(plans, day)
    note = _note(sources, day)
    previous = db.execute("SELECT body FROM records WHERE id=?", (note["id"],)).fetchone()
    before = json.loads(previous[0]) if previous else None
    result = dict(note=note, before=before, sources=sources)
    if not stage:
        return result
    if not sources:
        raise ValueError("这一天还没有可预览的计划或记录。")
    if note == before:
        raise ValueError("当天记录已经归档，内容没有变化。")
    if before:
        if not reason:
            raise ValueError("请填写此次更正的英文原因。")
        patch = {k: v for k, v in note.items() if v != before.get(k)}
        proposal = dict(patches={note["id"]: patch}, reason=reason)
    else:
        proposal = {"records": [note]}
    saved = packed(sources)
    row = db.execute("""SELECT r.draft FROM planner_reviews r JOIN drafts d ON d.id=r.draft
                        WHERE r.day=? AND d.archived_by IS NULL""", (day,)).fetchone()
    entry = {"at": now(), "text": packed(note)}
    if row:
        key = row["draft"]
        db.execute("UPDATE drafts SET notes=? WHERE id=?", (packed([entry]), key))
        db.execute("UPDATE planner_reviews SET sources=? WHERE draft=?", (saved, key))
    else:
        key = journal.new_draft(db, entry, day, note["title"])
        db.execute("INSERT INTO planner_reviews VALUES (?,?,?)", (key, day, saved))
    preview = journal.stage_locked(root, db, key, proposal)
    return dict(result, draft=key, confirmation=preview["confirmation"], reason=preview["reason"])


def approve(root, db, draft, confirmation):
    if not db.execute("SELECT 1 FROM planner_reviews WHERE draft=?", (draft,)).fetchone():
        raise ValueError("请先预览本次工作台的草稿。")
    try:
        journal.approve(root, db, draft, confirmation)
    except ValueError as error:
        raise ValueError("预览已失效或内容已归档，请重新核对。") from error
