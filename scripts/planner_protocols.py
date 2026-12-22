"""Immutable, reusable worksheet layouts in the isolated planner demo."""
from __future__ import annotations

import hashlib
import json
import re

from vault import now, packed


def ensure_table(db):
    """Create the protocol catalog table additively if missing (safe on demo and private DBs)."""
    db.execute("""
        CREATE TABLE IF NOT EXISTS planner_protocols(
            id TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL,
            op TEXT NOT NULL UNIQUE, digest TEXT NOT NULL, PRIMARY KEY(id, version)
        )
    """)


def initialize(db):
    if not db.execute("SELECT 1 FROM config WHERE key='demo' AND value='1'").fetchone():
        raise ValueError("Protocol 库仅用于隔离试用库。")
    ensure_table(db)


def catalog(db):
    return [json.loads(r[0]) for r in db.execute(
        "SELECT body FROM planner_protocols ORDER BY rowid DESC")]


def _key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", value):
        raise ValueError("请检查模板、模块或提交标识。")
    return value


def get(db, id, version):
    if type(version) is not int or not 1 <= version <= 2**63 - 1:
        raise ValueError("请选择有效的 Protocol 版本。")
    row = db.execute("SELECT body FROM planner_protocols WHERE id=? AND version=?",
                     (_key(id), version)).fetchone()
    if not row:
        raise ValueError("找不到指定的 Protocol 版本。")
    return json.loads(row[0])


def _text(value, *, notes=False):
    limit = 400 if notes else 120
    if (not isinstance(value, str) or len(value) > limit or any(ord(c) < 32 for c in value)
            or (not notes and not value.strip())):
        raise ValueError(f"请检查 Protocol 的名称或说明，限单行 {limit} 字符。")
    return value.strip()


def _modules(modules, templates):
    if not isinstance(modules, list) or not 1 <= len(modules) <= 200:
        raise ValueError("每份 Protocol 需要 1 至 200 个模块。")
    types = {t["id"] for t in templates}
    seen = set()
    result = []
    for item in modules:
        if not isinstance(item, dict) or item.keys() != {
                "id", "template", "title", "notes", "link", "autoInclude"}:
            raise ValueError("请使用完整的模块定义，移除本次计划或执行数据。")
        key = _key(item["id"])
        link = item["link"]
        if key in seen:
            raise ValueError("同一份 Protocol 中的模块标识不能重复。")
        if _key(item["template"]) not in types:
            raise ValueError("请选择有效的工作表类型。")
        if type(item["autoInclude"]) is not bool:
            raise ValueError("请明确是否包含新增对象。")
        if link is not None:
            if _key(link) not in seen:
                raise ValueError("引用的来源必须是这份 Protocol 中排在前面的模块。")
            if item["autoInclude"]:
                raise ValueError("关联模块的对象范围由来源决定。")
        seen.add(key)
        result.append(dict(item, title=_text(item["title"]), notes=_text(item["notes"], notes=True)))
    return result


def publish(db, body, templates, conflict):
    """Append one version inside the caller's write transaction."""
    if (not isinstance(body, dict) or body.keys() != {"action", "op", "rev", "protocol"}
            or body["action"] != "protocol"):
        raise ValueError("请提交完整的 Protocol 发布请求。")
    op = _key(body["op"])
    digest = hashlib.sha256(packed(body).encode()).hexdigest()
    retry = db.execute("SELECT digest,body FROM planner_protocols WHERE op=?", (op,)).fetchone()
    if retry:
        if retry[0] != digest:
            raise conflict("同一提交标识不能用于不同的发布。")
        return json.loads(retry[1])

    raw = body["protocol"]
    if not isinstance(raw, dict) or raw.keys() != {"id", "title", "modules"}:
        raise ValueError("通用 Protocol 只保存标识、名称和模块定义。")
    uid = _key(raw["id"])
    current = db.execute("SELECT coalesce(max(version),0) FROM planner_protocols WHERE id=?",
                         (uid,)).fetchone()[0]
    if type(body["rev"]) is not int or body["rev"] != current:
        raise conflict("该 Protocol 的版本已变化，请核对最新版本。")
    result = dict(id=uid, title=_text(raw["title"]), version=current+1,
                  modules=_modules(raw["modules"], templates), created=now())
    db.execute("INSERT INTO planner_protocols(id,version,body,op,digest) VALUES(?,?,?,?,?)",
               (uid, result["version"], packed(result), op, digest))
    return result
