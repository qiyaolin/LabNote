"""LabNote's JSON contract and checks over a complete proposed notebook.

Check the resulting collection together so a correction cannot invalidate an
existing link, even when the changed record has no links of its own.
"""

import re
from collections import defaultdict
from datetime import date
from graphlib import CycleError, TopologicalSorter
from pathlib import PureWindowsPath


# Required and optional names. Shared with the CLI for template generation.
_COMMON = "id kind date title".split()
_EXTRA = "status notes attachments links".split()
_TYPES = {
    "design": ("", "objective hypothesis groups controls replicates readouts data_plan protocol_id"),
    "task": ("status", "start end depends_on preparation"),
    "daily": ("", "plan completed observations data pending tomorrow"),
    "protocol": ("family version", "outline steps source sha256"),
    "construct": ("", "project target attempts candidates"),
    "culture": ("batch cell_line event",
                "parent_id passage vessel location confluency morphology action next_action run_id"),
    "observation": ("culture_id", "confluency morphology action next_action"),
    "run": ("assay", "design_id repeat protocol_id culture_ids steps samples result deviations "
                     "settings analysis_version fields_of_view rois antibodies"),
}
_ROWS = {
    "outline": ("type title scope description", "protocol_id"),
    "attempts": ("date label status", "id design_id run_id"),
    "candidates": ("id status", "label attempt_id run_id position conclusion storage "
                                 "sequence_status benchling_id"),
    "samples": ("position sample", "construct_id benchling_id culture_id result"),
    "steps": ("step status", "actual notes"),  # run only, protocol steps are strings
}
REQUIRED = {k: tuple(_COMMON + req.split()) for k, (req, _) in _TYPES.items()}
FIELDS = {k: tuple(dict.fromkeys([*REQUIRED[k], *_EXTRA, *opt.split()]))
          for k, (_, opt) in _TYPES.items()}
ROW_FIELDS = {k: tuple(req.split() + opt.split()) for k, (req, opt) in _ROWS.items()}
ARRAY_FIELDS = frozenset([
    *_ROWS, "attachments", "links", "depends_on", "culture_ids",
    "plan", "completed", "observations", "data", "pending", "tomorrow",
])
_TARGETS = {
    "links": None, "depends_on": "task", "protocol_id": "protocol", "run_id": "run",
    "parent_id": "culture", "culture_id": "culture", "culture_ids": "culture",
    "design_id": "design", "construct_id": "construct",
}
ID_RE = re.compile(r"[A-Z][A-Z0-9_-]{0,63}")
_DEVICE = re.compile(r"CON|PRN|AUX|NUL|(?:COM|LPT)[1-9]", re.I)
_CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")


def validate_id(value: str) -> None:
    """IDs also become filenames on the user's machine."""
    if not isinstance(value, str) or not ID_RE.fullmatch(value) or _DEVICE.fullmatch(value):
        raise ValueError(f"Invalid or reserved ID {value!r}. Use 1–64 uppercase letters, "
                         "digits, _ or -, starting with a letter.")


def validate_path(path: str, where: str) -> None:
    # Accept both platforms regardless of which one is performing validation.
    normalized = path.replace("\\", "/")
    local = re.sub(r"^[A-Za-z]:/", "", normalized)
    parts = local.split("/")
    if (not path.strip() or path != path.strip() or normalized.startswith("//")
            or normalized.startswith("~") or ":" in local
            or any(p.rstrip() == ".." or _DEVICE.fullmatch(p.split(".")[0].rstrip()) for p in parts)
            or not PureWindowsPath(path).name or any(ord(c) < 32 for c in path)):
        raise ValueError(f"{where}: expected a local file path without traversal")


def _outline_entry(item, where):
    if item["type"] not in ("section", "module"):
        raise ValueError(f"{where}.type: expected section or module")
    if "protocol_id" in item:
        if item["type"] != "module":
            raise ValueError(f"{where}: only a module can have a protocol_id")
        validate_id(item["protocol_id"])


def _shape(obj, where, allowed, required):
    if not isinstance(obj, dict):
        raise ValueError(f"{where}: expected an object")
    unknown = [str(k) for k in obj if k not in allowed]
    if unknown:
        raise ValueError(f"{where}: unknown fields: {', '.join(unknown)}")
    for field in required:
        if field not in obj or (isinstance(obj[field], str) and not obj[field].strip()):
            raise ValueError(f"{where}: {field} is required")
    for key, value in obj.items():
        label = f"{where}.{key}"
        if key in ARRAY_FIELDS:
            if not isinstance(value, list):
                raise ValueError(f"{label}: expected a list")
            if key == "outline" and not value:
                raise ValueError(f"{label}: expected a nonempty outline")
            for i, item in enumerate(value):
                at = f"{label}[{i}]"
                if key in _ROWS and not (key == "steps" and obj.get("kind") == "protocol"):
                    _shape(item, at, ROW_FIELDS[key], _ROWS[key][0].split())
                    if key == "outline":
                        _outline_entry(item, at)
                elif not isinstance(item, str) or not item.strip():
                    raise ValueError(f"{at}: expected nonempty text")
                elif key == "attachments":
                    validate_path(item, at)
            if key in _TARGETS:
                _unique(value, label)
        elif key in ("step", "version"):
            if type(value) is not int or value < 1:
                raise ValueError(f"{label}: expected a positive integer")
        elif not isinstance(value, str):
            raise ValueError(f"{label}: expected text")
        elif key == "id" and "kind" in obj:
            validate_id(value)
        elif key == "date":
            try:
                if date.fromisoformat(value).isoformat() != value:
                    raise ValueError
            except ValueError:
                raise ValueError(f"{label}: expected a valid YYYY-MM-DD date") from None


def _edges(obj):
    for field, target in _TARGETS.items():
        if obj.get(field):
            ids = obj[field] if field in ARRAY_FIELDS else [obj[field]]
            for record_id in ids:
                yield field, target, record_id
    for field in ("attempts", "candidates", "samples", "outline"):
        for row in obj.get(field, []):
            yield from _edges(row)


def references(record: dict) -> list[str]:
    """Return unique explicit outbound links, including evidence and samples."""
    return list(dict.fromkeys(rid for _, _, rid in _edges(record)))


def _validate_references(rid, record, records):
    for field, target, ref in _edges(record):
        if ref not in records or (target and records[ref]["kind"] != target):
            raise ValueError(f"{rid}.{field}: expected an existing {target or 'record'} "
                             f"reference, got {ref!r}")
        if field == "links" and ref == rid:
            raise ValueError(f"{rid}: links must refer to other records")


def validate_outline(outline, records: dict[str, dict]) -> None:
    """Check an unpublished document outline against the approved record index."""
    draft = {"outline": outline}
    _shape(draft, "draft", ("outline",), ("outline",))
    _validate_references("draft", draft, records)


def _unique(values, label):
    seen = set()
    for value in values:
        if value in seen:
            raise ValueError(f"{label}: duplicate {value!r}")
        seen.add(value)


def _protocol(r):
    if r.get("status") == "template":
        if r.get("steps"):
            raise ValueError(f"{r['id']}: a template must not include steps")
    elif not r.get("steps"):
        raise ValueError(f"{r['id']}: steps are required for a non-template protocol")
    if r.get("source") or r.get("sha256"):
        digest = r.get("sha256", "")
        source = r.get("source", "")
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or not re.fullmatch(
                rf"protocols/originals/{digest}\.[A-Za-z0-9]+", source):
            raise ValueError(f"{r['id']}: expected archived source and matching sha256")


def _identifier(value, label):
    if not value or value.strip() != value:
        raise ValueError(f"{label}: expected an ID without surrounding whitespace")
    return value


def benchling_index(records: dict[str, dict]) -> dict[str, tuple[str, dict]]:
    """Index one owner per external ID in a shape-checked collection."""
    owners = {}
    for rid, record in records.items():
        if record["kind"] != "construct":
            continue
        for candidate in record.get("candidates", []):
            if "benchling_id" not in candidate:
                continue
            label = f"{rid}/{candidate['id']}.benchling_id"
            external = _identifier(candidate["benchling_id"], label)
            if candidate.get("sequence_status") != "confirmed":
                raise ValueError(f"{label}: requires an explicit sequence_status of 'confirmed'")
            if external in owners:
                owner, other = owners[external]
                raise ValueError(f"{label}: duplicate {external!r} already assigned to "
                                 f"{owner}/{other['id']}")
            owners[external] = rid, candidate
    return owners


def _construct(r, records):
    attempts = set()
    for attempt in r.get("attempts", []):
        if "id" in attempt:
            key = _identifier(attempt["id"], f"{r['id']} attempt id")
            if key in attempts:
                raise ValueError(f"{r['id']} attempt id: duplicate {key!r}")
            attempts.add(key)
        if "design_id" in attempt and not attempt["design_id"]:
            raise ValueError(f"{r['id']}: expected an existing design_id")
    _unique((c["id"] for c in r.get("candidates", [])), f"{r['id']} candidate id")
    for candidate in r.get("candidates", []):
        if "attempt_id" in candidate and candidate["attempt_id"] not in attempts:
            raise ValueError(f"{r['id']}/{candidate['id']}: unknown attempt_id "
                             f"{candidate['attempt_id']!r} for this construct")
        position = candidate.get("position")
        if not position:
            continue
        run = records.get(candidate.get("run_id"), {})
        sample = next((s for s in run.get("samples", []) if s["position"] == position), None)
        if (not sample or sample.get("construct_id") not in (None, "", r["id"])
                or ("benchling_id" in sample and sample["benchling_id"] != candidate.get("benchling_id"))):
            raise ValueError(f"{r['id']}/{candidate['id']}: position {position!r} needs a "
                             "matching sample in the linked run for this candidate")


def _run(r, records, owners):
    if r["assay"] not in ("PCR", "Gel", "WB", "Imaging", "Analysis", "Other"):
        raise ValueError(f"{r['id']}: invalid assay")
    def position(sample):
        label = sample["position"].strip()
        if r["assay"] == "PCR" and re.fullmatch("[A-Za-z]0*[1-9][0-9]*", label):
            return label[0].upper() + label[1:].lstrip("0")
        return label

    _unique(map(position, r.get("samples", [])), f"{r['id']} sample position")
    for sample in r.get("samples", []):
        if "benchling_id" in sample:
            external = sample["benchling_id"]
            if external not in owners or owners[external][0] != sample.get("construct_id"):
                raise ValueError(f"{r['id']}/{sample['position']}: benchling_id {external!r} "
                                 "needs an existing owner and matching construct_id")
    protocol = records.get(r.get("protocol_id"), {})
    count = len(protocol.get("steps", []))
    _unique((s["step"] for s in r.get("steps", [])), f"{r['id']} step")
    for row in r.get("steps", []):
        if row["step"] > count:
            raise ValueError(f"{r['id']}: step {row['step']} not found in the linked protocol")


def _task(r):
    if r["status"] not in ("planned", "deferred", "done", "cancelled"):
        raise ValueError(f"{r['id']}: invalid task status")
    start, end = r.get("start", ""), r.get("end", "")
    if (start or end) and not (_CLOCK.fullmatch(start) and _CLOCK.fullmatch(end) and start < end):
        raise ValueError(f"{r['id']}: start and end must be increasing HH:MM times")


def _culture(r):
    if r["event"] not in ("start", "passage", "split", "freeze", "thaw", "transfer", "end"):
        raise ValueError(f"{r['id']}: invalid culture event")
    if bool(r.get("parent_id")) != (r["event"] != "start"):
        raise ValueError(f"{r['id']}: omit parent_id for start, provide it for all other events")
    if bool(r.get("run_id")) != (r["event"] == "transfer"):
        raise ValueError(f"{r['id']}: run_id must be set for transfer events only")


def validate_shapes(records: dict[str, dict]) -> None:
    """Check the structural contract before resolving any record references."""
    if not isinstance(records, dict):
        raise ValueError("Expected a mapping of IDs to records")
    # First validate every shape. Nested IDs can point to later records.
    for rid, r in records.items():
        validate_id(rid)
        kind = r.get("kind") if isinstance(r, dict) else None
        if not isinstance(kind, str) or kind not in FIELDS:
            raise ValueError(f"{rid}: unknown or missing kind")
        _shape(r, rid, FIELDS[kind], REQUIRED[kind])
        if r["id"] != rid:
            raise ValueError(f"{rid}: key must match record id")


def validate(records: dict[str, dict]) -> None:
    validate_shapes(records)
    owners = benchling_index(records)
    graph = TopologicalSorter()
    daily_dates, versions = [], []
    for rid, r in records.items():
        _validate_references(rid, r, records)
        kind = r["kind"]
        if kind == "task":
            _task(r)
            graph.add(rid, *r.get("depends_on", []))
        elif kind == "culture":
            _culture(r)
            if r.get("parent_id"):
                graph.add(rid, r["parent_id"])
        elif kind == "daily":
            daily_dates.append(r["date"])
        elif kind == "protocol":
            _protocol(r)
            graph.add(rid, *(item["protocol_id"] for item in r.get("outline", [])
                             if "protocol_id" in item))
            versions.append((r["family"].strip(), r["version"]))
        elif kind == "construct":
            _construct(r, records)
        elif kind == "run":
            _run(r, records, owners)
    _unique(daily_dates, "Daily date")
    _unique(versions, "Protocol family and version")
    try:
        graph.prepare()
    except CycleError as exc:
        raise ValueError("Dependency or lineage cycle: " + " → ".join(exc.args[1])) from None


def alerts(records: dict[str, dict]) -> dict[str, list[str]]:
    """Open task blockers and same-day scheduling conflicts, sorted by ID."""
    messages = defaultdict(set)
    schedule = defaultdict(list)
    for rid, task in records.items():
        if task["kind"] != "task" or task["status"] not in ("planned", "deferred"):
            continue
        for dependency in task.get("depends_on", []):
            if records[dependency]["status"] != "done":
                messages[rid].add(f"Waiting on {dependency}")
        if task.get("start"):
            schedule[task["date"]].append((task["start"], task["end"], rid))
    for slots in schedule.values():
        slots.sort()
        for i, (_, end, rid) in enumerate(slots):
            for j in range(i + 1, len(slots)):
                start, _, other = slots[j]
                if start >= end:
                    break
                messages[rid].add(f"Overlaps {other}")
                messages[other].add(f"Overlaps {rid}")
    return {rid: sorted(messages[rid]) for rid in sorted(messages)}
