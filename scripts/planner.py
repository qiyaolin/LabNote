"""Plan editing and execution in a dedicated local demonstration notebook."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import date
from pathlib import PureWindowsPath

import journal
import model
import planner_protocols
import planner_review
import planner_workbench
from vault import now, packed


class Conflict(ValueError):
    """The edit was based on a plan version that is no longer current."""


TEMPLATES = [
    dict(id="reading", title="NanoDrop measurements", label="浓度读数", unit="ng/µL", version=1),
    dict(id="imaging", title="Live-cell imaging", label="按孔成像", unit="", version=1),
    dict(id="review", title="Image review", label="阅图记录", unit="", version=1),
    dict(id="check", title="Review", label="通用核对", unit="", version=1),
]


def ensure_tables(db):
    """Additively ensure modular workbench tables exist in an initialized notebook."""
    db.executescript("""
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS planner_plans(id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS planner_edits(
            op TEXT PRIMARY KEY, digest TEXT NOT NULL, plan TEXT NOT NULL,
            revision INTEGER NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL,
            detail TEXT NOT NULL, UNIQUE(plan, revision)
        );
        CREATE TABLE IF NOT EXISTS planner_reviews(draft TEXT PRIMARY KEY, day TEXT NOT NULL, sources TEXT NOT NULL);
        COMMIT;
    """)
    with db:
        planner_protocols.ensure_table(db)


def initialize(db):
    if db.execute("SELECT value FROM config WHERE key='demo'").fetchone()[0] != "1":
        raise ValueError("计划工作台仅用于隔离试用库。")
    ensure_tables(db)


def _plans(db):
    return [json.loads(r[0]) for r in db.execute("SELECT body FROM planner_plans ORDER BY rowid DESC")]


def state(db):
    with db:
        db.execute("BEGIN")
        return dict(plans=_plans(db), today=date.today().isoformat(), templates=TEMPLATES,
                    protocols=planner_protocols.catalog(db),
                    archives=planner_review.archives(db))


def _text(value, limit=120, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"请检查必填文本和长度上限（{limit} 字符）。")
    if any(ord(c) < 32 for c in value):
        raise ValueError("请使用单行文字。")
    return value.strip()


def _key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", value):
        raise ValueError("缺少有效标识。")
    return value


def _rows(value, key):
    if not isinstance(value, list) or len(value) > 200 or not all(isinstance(r, dict) for r in value):
        raise ValueError("请选择有效的对象和工作。")
    if len({_key(r.get(key)) for r in value}) != len(value):
        raise ValueError("不能重复添加同一项。")
    return value


def _day(value):
    return journal.day(value) if value is not None else None


def _flag(value):
    if type(value) is not bool:
        raise ValueError("请明确选择状态。")
    return value


def _reading(value):
    text = _text(value, 24, False)
    if text and not re.fullmatch(r"[+-]?(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)", text):
        raise ValueError("请输入完整的数字或留空。")
    return text.replace(",", ".")


def _designs(db, plan, subjects):
    """A plan records references, never file contents or a new attempt."""
    frozen = {s["design"]["design_id"]: s["design"] for p in _plans(db)
              if p.get("kind") == "cloning" and p["status"] == "active"
              for s in p["subjects"]}
    seen = set()
    for entry, raw in zip(plan["subjects"], subjects):
        ref = raw.get("design")
        if not isinstance(ref, dict) or set(ref) != {"construct_id", "design_id", "label", "file"}:
            raise ValueError("请为每个 Plasmid 单独指定设计信息。")
        for key in ("construct_id", "design_id"):
            model.validate_id(ref[key])
        did = ref["design_id"]
        if did in seen:
            raise ValueError("同一设计已在本计划中。请核对目标。")
        seen.add(did)
        file = _text(ref["file"], 2048, False)
        if file:
            model.validate_path(file, "SnapGene")
            if PureWindowsPath(file).suffix.lower() != ".dna":
                raise ValueError("请填写 SnapGene .dna 文件名或本地路径，也可以先留空。")
        design = dict(ref, label=_text(ref["label"], 80, False), file=file)
        if did in frozen and design != frozen[did]:
            raise ValueError("这份设计已经定稿。更换设计时请为该目标另建版本。")
        entry["design"] = design


def _plan(db, raw, publish):
    versions = {}

    def source_version(ref):
        # The initial plan and many worksheets can cite the same publication.
        if not isinstance(ref, dict) or type(ref.get("version")) is not int:
            raise ValueError("请选择有效的 Protocol 版本。")
        key = (_key(ref.get("id")), ref["version"])
        if key not in versions:
            versions[key] = planner_protocols.get(db, *key)
        return versions[key]

    # Rebuild only the editable fields. Execution facts never come from a template.
    plan = dict(id=_key(raw.get("id")), title=_text(raw.get("title")),
                status="active" if publish else "draft", subjects=[], items=[])
    if "protocol" in raw:
        version = source_version(raw["protocol"])
        plan["protocol"] = {k: version[k] for k in ("id", "version", "title")}
    if "plate" in raw:
        plan["plate"] = _text(raw["plate"], 64)
    wells = set()
    for obj in _rows(raw.get("subjects"), "id"):
        subject = dict(id=obj["id"], source=_text(obj.get("source", ""), 160, False))
        if "plate" in plan:
            well = _key(obj.get("well"))
            if not re.fullmatch(r"[A-H](?:0[1-9]|1[0-2])", well) or well in wells:
                raise ValueError("请选择不重复的有效孔位（A01 至 H12）。")
            wells.add(well)
            alias = _text(obj.get("alias", ""), 80, False)
            subject.update(well=well, name=plan["plate"]+" / "+well+(" · "+alias if alias else ""))
            if alias:
                subject["alias"] = alias
        else:
            subject["name"] = _text(obj.get("name"))
        plan["subjects"].append(subject)
    if "kind" in raw:
        if raw["kind"] != "cloning" or "plate" in raw:
            raise ValueError("计划类型与本次对象不一致。")
        plan["kind"] = "cloning"
        _designs(db, plan, raw["subjects"])
    elif any("design" in s for s in raw["subjects"]):
        raise ValueError("请在 Cloning 计划中引用目标设计。")
    ids = {s["id"] for s in plan["subjects"]}
    used = set()
    members = {}
    for item in _rows(raw.get("items"), "id"):
        template = next((t for t in TEMPLATES if t["id"] == item.get("template")), None)
        if not template:
            raise ValueError("请选择工作表模板。")
        if template["id"] == "imaging" and "plate" not in plan:
            raise ValueError("成像工作表需要指定玻底 96 孔板。")
        entry = dict(id=item["id"], title=_text(item.get("title")), template=template["id"],
                     templateVersion=template["version"], unit=template["unit"],
                     autoInclude=_flag(item.get("autoInclude", not plan["items"])),
                     link=item.get("link"),
                     defaultDay=_day(item.get("defaultDay")),
                     notes=_text(item.get("notes", ""), 400, False), rows=[])
        if "origin" in item:
            origin = item["origin"]
            version = source_version(origin)
            module_id = _key(origin.get("module"))
            module = next((m for m in version["modules"] if m["id"] == module_id), None)
            if not module or module["template"] != entry["template"]:
                raise ValueError("来源版本中找不到对应模块，或工作表类型不一致。")
            entry["origin"] = dict(id=version["id"], version=version["version"],
                                   title=version["title"], module=module_id, moduleTitle=module["title"])
        for data in _rows(item.get("rows"), "subject"):
            if data["subject"] not in ids:
                raise ValueError("工作表引用了不存在的对象。")
            used.add(data["subject"])
            row = dict(subject=data["subject"], day=_day(data.get("day")),
                       repeat=_flag(data.get("repeat", False)))
            if row["repeat"] and template["id"] != "reading":
                raise ValueError("重测标记只适用于读数表。")
            known = _reading(data.get("known", ""))
            if known:
                if template["id"] != "reading":
                    raise ValueError("已有读数只适用于读数表。")
                row["known"] = known
            if publish:
                row.update(originalDay=row["day"], version=1, value="", valueDay=None,
                           doneDay=None, adopted=None)
            entry["rows"].append(row)
        selected = {r["subject"] for r in entry["rows"]}
        if entry["link"] is not None:
            link = _key(entry["link"])
            if link not in members or entry["autoInclude"]:
                raise ValueError("引用的来源必须在本表之前，参与范围由来源决定。")
            if selected != members[link]:
                raise ValueError("关联表与来源表的对象不一致，请检查引用范围。")
        members[entry["id"]] = selected
        if publish and not entry["rows"]:
            raise ValueError("每份工作表至少选择一个参与对象。")
        plan["items"].append(entry)
    if publish and (not used or ids != used):
        raise ValueError("定稿前，请给每个对象安排至少一项工作。")
    if publish:
        plan["published"] = now()
    return plan


def _update(plan, body):
    if plan["status"] != "active":
        raise ValueError("请先确定本次计划。")
    item = next((x for x in plan["items"] if x["id"] == body.get("item")), None)
    row = item and next((r for r in item["rows"] if r["subject"] == body.get("subject")), None)
    if not row:
        raise ValueError("无法定位工作表中的对象。")
    action = body["action"]
    when = _day(body.get("day"))
    before = row.copy()
    if action == "move":
        if "day" not in body or row["doneDay"]:
            raise ValueError("已完成的工作保留原安排，请检查改期范围。")
        if row["day"] != when:
            row.update(day=when, version=row["version"] + 1)
    elif not when:
        raise ValueError("请提供实际日期。")
    elif action == "confirm":
        done = _flag(body.get("done"))
        if done and row["doneDay"] and row["doneDay"] != when:
            raise ValueError("该项已在另一天确认，请先核对原确认。")
        row.update(doneDay=when if done else None, adopted=row["version"] if done else None)
    elif action == "record":
        raw = body.get("value")
        value = _reading(raw) if item["unit"] else _text(raw, 400, False)
        if not value:
            row["valueDay"] = None
        elif not row["value"]:
            row["valueDay"] = when
        row["value"] = value
    return dict(item=item["id"], subject=row["subject"], before=before, after=row.copy())


def _save(db, body):
    action = body["action"]
    op = _key(body.get("op"))
    digest = hashlib.sha256(packed(body).encode()).hexdigest()
    previous = db.execute("SELECT digest FROM planner_edits WHERE op=?", (op,)).fetchone()
    if previous:
        if previous[0] != digest:
            raise Conflict("同一提交标识不能用于不同的修改。")
        return
    editing = action in ("save", "publish", "workbench_update")
    raw = body.get("plan") if editing else body
    if not isinstance(raw, dict):
        raise ValueError("缺少本次计划。")
    uid = _key(raw.get("id"))
    stored = db.execute("SELECT body FROM planner_plans WHERE id=?", (uid,)).fetchone()
    current = json.loads(stored[0]) if stored else None
    rev = current["revision"] if current else 0
    if type(body.get("rev")) is not int or body["rev"] != rev:
        raise Conflict("计划已在其他页面更新。当前输入已保留，请核对最新版本。")
    if action == "workbench_update":
        if not current or current.get("kind") != "modular" or current["status"] != "active":
            raise ValueError("请先定稿模块化计划，再保存现场记录。")
        plan = planner_workbench.validate_plan(raw, False, current)
        detail = {"summary": _text(body.get("summary", "Updated bench execution"), 200, False)}
    elif editing and (raw.get("kind") == "modular" or (current and current.get("kind") == "modular")):
        if current and current["status"] == "active":
            raise ValueError("原计划已定稿。请在执行页保存现场更改。")
        if current and current.get("kind") != "modular":
            raise ValueError("不能更换已保存草稿的类型。")
        plan = planner_workbench.validate_plan(raw, action == "publish", current)
        if action == "publish":
            plan["published"] = now()
        detail = {}
    elif editing:
        if current and current["status"] == "active":
            raise ValueError("原计划已定稿。请在执行页更改本次安排。")
        plan = _plan(db, raw, action == "publish")
        if current and current.get("kind") != plan.get("kind"):
            raise ValueError("不能更换已保存草稿的类型。")
        if current and current.get("protocol") != plan.get("protocol") and not (
            plan.get("kind") == "cloning" and "protocol" not in current
        ):
            raise ValueError("草稿已绑定所选的 Protocol 版本。请另建计划以使用其他版本。")
        detail = {}
    else:
        if not current:
            raise ValueError("找不到计划。")
        plan = current
        if action == "apply":
            edits = body.get("edits")
            if not isinstance(edits, list) or not 1 <= len(edits) <= 1000 or not all(
                    isinstance(e, dict) and e.get("action") in ("move", "confirm", "record") for e in edits):
                raise ValueError("请选择需要保存的变更。")
            detail = {"edits": [dict(_update(plan, e), action=e["action"]) for e in edits]}
        else:
            detail = _update(plan, body)
    plan["revision"] = rev + 1
    db.execute("""INSERT INTO planner_plans VALUES (?,?)
                  ON CONFLICT(id) DO UPDATE SET body=excluded.body""", (uid, packed(plan)))
    db.execute("INSERT INTO planner_edits VALUES (?,?,?,?,?,?,?)",
               (op, digest, uid, rev+1, now(), action, packed(detail)))
    if plan["status"] == "active":
        planner_review.invalidate(db, _plans(db))


def handle(root, db, body):
    if not isinstance(body, dict):
        raise ValueError("需要一个操作。")
    action = body.get("action")
    if action == "protocol":
        with db:
            db.execute("BEGIN IMMEDIATE")
            planner_protocols.publish(db, body, TEMPLATES, Conflict)
        return state(db)
    if action == "history":
        return {"history": [dict(action=r["action"], revision=r["revision"], at=r["at"],
                                 **json.loads(r["detail"])) for r in db.execute(
            "SELECT * FROM planner_edits WHERE plan=? ORDER BY revision DESC", (_key(body.get("id")),))]}
    if action == "approve":
        planner_review.approve(root, db, _key(body.get("draft")), _key(body.get("confirmation")))
    elif action in ("note", "stage"):
        when = journal.day(body.get("day"))
        with db:
            db.execute("BEGIN IMMEDIATE" if action == "stage" else "BEGIN")
            return planner_review.review(root, db, _plans(db), when, action == "stage",
                                         _text(body.get("reason", ""), 400, False))
    elif action in ("save", "publish", "move", "record", "confirm", "apply", "workbench_update"):
        with db:
            db.execute("BEGIN IMMEDIATE")
            _save(db, body)
    else:
        raise ValueError("未知操作。")
    return state(db)
