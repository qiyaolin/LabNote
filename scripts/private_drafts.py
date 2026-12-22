"""Private document editing. Only explicit saves append document and workbook snapshots."""
from __future__ import annotations

import json
from itertools import groupby

import journal
from vault import draft_outline, now


class Conflict(ValueError):
    """An edit or template selection is no longer current."""


def _private(db):
    if not db.execute("SELECT 1 FROM config WHERE key='demo' AND value='0'").fetchone():
        raise ValueError("请选择已初始化的私人库。")


def _editable(row, notes):
    # The annotation command reserves this title prefix for its attachment proposals.
    return (row["source"] is None and not notes[0].get("kind")
            and not row["title"].startswith("Figure labels · "))


def listing(db):
    _private(db)
    drafts, templates = [], []
    rows = db.execute("""SELECT id, title, day, revision, notes, source, proposal IS NOT NULL AS staged
                         FROM drafts WHERE archived_by IS NULL AND source IS NULL
                         ORDER BY json_extract(notes, '$[#-1].at') DESC, rowid DESC""")
    for row in rows:
        notes = json.loads(row["notes"])
        item = dict(id=row["id"], title=row["title"], revision=row["revision"])
        if notes[0].get("kind") == "protocol-template":
            templates.append(dict(item, outline=draft_outline(notes) or []))
        elif _editable(row, notes):
            saved = next((n["document"] for n in reversed(notes) if "document" in n), None)
            if saved:
                item["title"] = saved["title"]
                if saved.get("sheets"):
                    item["hasSheets"] = True
            drafts.append(dict(item, date=row["day"], staged=bool(row["staged"])))
    versions = db.execute("""SELECT id, json_extract(body, '$.title') AS title,
                             json_extract(body, '$.family') AS family, json_extract(body, '$.version') AS version
                             FROM records WHERE json_extract(body, '$.kind')='protocol'
                             ORDER BY family, version DESC""")
    return dict(drafts=drafts, templates=templates, versions=[dict(row) for row in versions])


def _load(db, key):
    if isinstance(key, str):
        try:
            return journal.draft(db, key)
        except ValueError:
            pass
    raise ValueError("找不到可用的草稿，或该草稿已归档。")


def _view(row):
    notes = row["notes"]
    if not _editable(row, notes):
        raise ValueError("请选择普通文字草稿。")

    # Consecutive jot entries form a single text block. Never infer fields from the prose.
    versions = []
    document = dict(title=row["title"], text="", references=[], template=None)
    snapshot = None
    for saved, entries in groupby(notes, lambda note: "document" in note):
        if saved:
            for entry in entries:
                document, snapshot = entry["document"], entry["templateSnapshot"]
                versions.append(dict(at=entry["at"], document=document, templateSnapshot=snapshot))
        else:
            additions = list(entries)
            text = "\n\n".join(filter(None, [document["text"], *(n["text"] for n in additions)]))
            versions.append(dict(at=additions[-1]["at"], document=dict(document, text=text),
                                 templateSnapshot=snapshot))
    latest = versions.pop()
    return dict(id=row["id"], title=row["title"], revision=row["revision"], date=row["day"],
                staged=bool(row["proposal"]), questions=row["questions"], history=versions,
                document=latest["document"], templateSnapshot=latest["templateSnapshot"])


def get(db, key):
    _private(db)
    return _view(_load(db, key))


def _text(value, limit, *, multiline=False):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"请检查文字格式和长度上限（{limit} 字符）。")
    if any(ord(c) < 32 and not (multiline and c in "\r\n\t") for c in value):
        raise ValueError("文字包含不支持的字符。")
    return value if multiline else value.strip()


def _validate_sheets(sheets):
    """Validate raw cells in place without interpreting their text or changing coordinates."""
    if not isinstance(sheets, list) or len(sheets) > 24:
        raise ValueError("工作簿最多包含 24 张表。")
    names = set()
    for sheet in sheets:
        if not isinstance(sheet, dict) or sheet.keys() != {"name", "cells"}:
            raise ValueError("请检查工作表名称和单元格。")
        name = sheet["name"]
        if (not _text(name, 31) or name.startswith("'") or name.endswith("'")
                or any(c in name for c in "[]:*?/\\")):
            raise ValueError("请检查工作表名称。")
        if name.casefold() in names:
            raise ValueError("工作表名称不能重复。")
        names.add(name.casefold())
        cells = sheet["cells"]
        if not isinstance(cells, list) or len(cells) > 500:
            raise ValueError("每张工作表最多包含 500 行。")
        for row in cells:
            if not isinstance(row, list) or len(row) > 52:
                raise ValueError("每张工作表最多包含 52 列。")
            for value in row:
                if value is not None:
                    _text(value, 8192, multiline=True)


def _document(value):
    if not isinstance(value, dict) or value.keys() - {"sheets"} != {"title", "text", "references", "template"}:
        raise ValueError("请提交完整的文档。")
    title = _text(value["title"], 200)
    if not title:
        raise ValueError("请填写文档标题。")
    refs = []
    if not isinstance(value["references"], list):
        raise ValueError("请检查资料列表。")
    for item in value["references"]:
        if not isinstance(item, dict) or item.keys() != {"label", "location"}:
            raise ValueError("请检查资料名称和位置。")
        label, location = _text(item["label"], 200), _text(item["location"], 2048)
        if label or location:
            refs.append(dict(label=label, location=location))
    ref = value["template"]
    if ref is not None:
        if not isinstance(ref, dict) or ref.keys() not in ({"id", "revision"}, {"id", "version"}):
            raise ValueError("请选择一个明确的模板版本。")
        number = ref.get("revision", ref.get("version"))
        if type(number) is not int or number < 1 or not isinstance(ref["id"], str) or not ref["id"]:
            raise ValueError("请检查模板编号和版本。")
    result = dict(title=title, text=_text(value["text"], 100000, multiline=True), references=refs, template=ref)
    sheets = value.get("sheets", [])
    _validate_sheets(sheets)
    if sheets:
        result["sheets"] = sheets
    return result


def _snapshot(db, ref, current):
    if ref is None:
        return None
    if current:
        for version in [current, *reversed(current["history"])]:
            if version["document"]["template"] == ref:
                return version["templateSnapshot"]
    if "revision" in ref:
        row = _load(db, ref["id"])
        if row["notes"][0].get("kind") != "protocol-template" or row["source"] is not None:
            raise ValueError("请选择模板草稿。")
        if row["revision"] != ref["revision"]:
            raise Conflict("模板草稿有更新，请核对后重新选择。")
        return dict(title=row["title"], outline=draft_outline(row["notes"]) or [])
    row = db.execute("SELECT body FROM records WHERE id=?", (ref["id"],)).fetchone()
    record = json.loads(row[0]) if row else {}
    if record.get("kind") != "protocol" or record["version"] != ref["version"]:
        raise ValueError("找不到指定的已归档模板版本。")
    return dict(title=record["title"], outline=record.get("outline", []))


def save(db, key, revision, document):
    _private(db)
    if type(revision) is not int or revision < 0 or (key is None) != (revision == 0):
        raise ValueError("请检查草稿修订号。")
    document = _document(document)
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = _load(db, key) if key is not None else None
        current = _view(row) if row else None
        if current:
            if current["document"] == document and revision <= current["revision"]:
                return current
            if revision != current["revision"]:
                raise Conflict("草稿已修改，请核对最新内容。")
        entry = dict(at=now(), text="Saved a private document.", document=document,
                     templateSnapshot=_snapshot(db, document["template"], current))
        if current:
            journal._append_entry(db, row, entry, current["questions"])
        else:
            key = journal.new_draft(db, entry, None, "Private draft")
        return _view(_load(db, key))
