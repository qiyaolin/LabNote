"""Render read-only English Markdown views of validated LabNote records."""

from collections import defaultdict
from html import escape
from pathlib import PurePosixPath, PureWindowsPath
import re
from urllib.parse import quote

from model import references

_ASSAYS = {
    "PCR": ("PCR", "Well / position", "Well Map"),
    "Gel": ("Gel Electrophoresis", "Lane", "Lane Map"),
    "WB": ("Western Blot", "Lane", "Lane Map"),
    "Imaging": ("Imaging", "Field / position", "Image Index"),
    "Analysis": ("Image Analysis", "ROI / position", "Analysis Index"),
}


def _text(value=""):
    """Keep record text inside a single Markdown cell, never as markup."""
    value = "<br>".join(escape(line.strip(), quote=False) for line in str(value).splitlines())
    # Keep decimal points, signs and sample identifiers legible in a text editor.
    value = re.sub(r"^(\d{1,9})([.)])(?=\s)", lambda m: f"{m[1]}&#{ord(m[2])};", value)
    markers = r"[\\`*\[\]|$]|(?<!\w)_|_(?!\w)|~(?=~)|^[#=:]|^[-+](?=[\s-])"
    return re.sub(markers, lambda m: f"&#{ord(m[0])};", value)


def _path(record):
    if record["kind"] == "daily":
        return f"daily/{record['date']}.md"
    folder = "protocols" if record["kind"] == "protocol" else "experiments"
    return f"{folder}/{record['id']}.md"


def _file(path, *, label=None):
    """All output directories are exactly one level below the notebook root."""
    if not path:
        return ""
    name = path.replace("\\", "/")
    if name.startswith("//"):
        return _text(path)
    if re.match("^[A-Za-z]:/", name):
        target = PureWindowsPath(name).as_uri()
    elif name.startswith("/"):
        target = PurePosixPath(name).as_uri()
    elif ":" in name or ".." in name.split("/"):
        return _text(path)
    else:
        target = "../" + quote(name)
    return f"[{_text(label or path)}]({target})"


def _files(record):
    """Keep long archive hashes and absolute paths out of narrow table columns."""
    links = []
    for n, path in enumerate(dict.fromkeys(record.get("attachments", [])), 1):
        name = PureWindowsPath(path).name
        if len(name) > 24:
            name = f"File {n}{PureWindowsPath(name).suffix}"
        links.append(_file(path, label=name))
    return "<br>".join(links)


def _table(headers, rows):
    def line(row):
        return "| " + " | ".join(cell or "—" for cell in row) + " |"
    rows = list(rows) or [[""] * len(headers)]
    return "\n".join([line(headers), line(["---"] * len(headers)), *map(line, rows)])


def _bullets(lines):
    return "\n".join(f"- {line}" for line in lines) or "—"


def _time(task):
    return f"{task['start']}–{task['end']}" if task.get("start") else ""


class _Index:
    def __init__(self, records):
        self.records = records
        self.incoming = defaultdict(list)
        self.on_date = defaultdict(list)
        self.attempts_on_date = defaultdict(list)
        self.daily = {}
        self.children = defaultdict(list)
        self.observations = defaultdict(list)
        self.lineages = {}
        self.root = {}
        self.order = {}
        for rec in sorted(records.values(), key=lambda r: (r["date"], r.get("start", ""), r["id"])):
            rid = rec["id"]
            for target in references(rec):
                self.incoming[target].append(rid)
            if rec["kind"] == "daily":
                self.daily[rec["date"]] = rid
            else:
                self.on_date[rec["date"]].append(rid)
            for attempt in rec.get("attempts", []):
                if attempt.get("id"):
                    self.attempts_on_date[attempt["date"]].append((rid, attempt))
            if rec.get("parent_id"):
                self.children[rec["parent_id"]].append(rid)
            elif rec["kind"] == "culture":
                self.lineages[rid] = [rid]
            if rec["kind"] == "observation":
                self.observations[rec["culture_id"]].append(rid)
        # Breadth-first order keeps each lineage independent of record input order.
        for root, nodes in self.lineages.items():
            for position, rid in enumerate(nodes):
                self.root[rid] = root
                self.order[rid] = position
                nodes.extend(self.children[rid])

    def culture_order(self, record):
        branch = record.get("culture_id", record["id"])
        return (record["date"], self.root[branch], self.order[branch],
                record["kind"] == "observation", record["id"])


class _Page:
    """The blank templates and the populated pages use the same sections."""

    def __init__(self, index, record):
        self.idx, self.r = index, record
        self.blank = not record.get("id")
        self.parts = []
        self.seen = set()

    def link(self, rid, *, title=False):
        if not rid:
            return ""
        self.seen.add(rid)
        rec = self.idx.records[rid]
        label = f"{rid} · {_text(rec['title'])}" if title else rid
        return f"[{label}](../{_path(rec)})"

    def group(self, ids):
        return ", ".join(self.link(rid) for rid in ids)

    def section(self, title, value):
        self.parts += [f"## {title}", value or "—"]

    @staticmethod
    def fields(pairs):
        return _table(("Field", "Value"), pairs)

    def daily(self):
        same_day = self.idx.on_date[self.r["date"]]
        culture = [i for i in same_day if self.idx.records[i]["kind"] in ("culture", "observation")]
        for n, (key, label) in enumerate([
            ("plan", "Today's Plan"), ("completed", "Work Completed"),
            ("observations", "Observations & Deviations"), ("data", "Data & Attachments"),
            ("pending", "Pending Tasks"), ("tomorrow", "Plan for Tomorrow"),
        ], 1):
            items = [_text(x) for x in self.r.get(key, [])]
            if key == "data":
                items += [_file(x) for x in self.r.get("attachments", [])]
            self.parts.append(f"## {n}. {label}")
            if items or key != "observations" or not culture:
                self.parts.append(_bullets(items))
            if key == "observations" and (culture or self.blank):
                self.parts.extend(["**Cell culture**", self.culture_table(culture, daily=True)])
        other = [i for i in same_day if i not in self.seen]
        if other:
            self.parts.extend(["**Records for this day**",
                               _bullets(self.link(i, title=True) for i in other)])
        attempts = self.idx.attempts_on_date[self.r["date"]]
        if attempts:
            rows = []
            for master, attempt in attempts:
                aid = attempt["id"]
                url = f"../dashboard/index.html#record/{master}/attempt/{quote(aid, safe='')}"
                rows.append([master, f"[{_text(aid)}]({url})", _text(attempt["label"]),
                             _text(attempt["status"])])
            self.parts.extend(["**Attempts for this day**",
                               _table(["Construct ID", "Attempt ID", "Attempt", "Status"], rows)])

    def design(self):
        r = self.r
        self.section("Objective & Hypothesis", self.fields([
            ("Objective", _text(r.get("objective", ""))),
            ("Hypothesis", _text(r.get("hypothesis", "")))]))
        self.section("Experimental Design", _text(r.get("groups", "")))
        self.section("Samples & Controls", _text(r.get("controls", "")))
        self.section("Replicates", _text(r.get("replicates", "")))
        self.section("Protocol Reference", self.protocol_link(r.get("protocol_id")))
        related = dict.fromkeys(self.idx.incoming[r["id"]] + r.get("links", []))
        runs = [self.idx.records[i] for i in related if self.idx.records[i]["kind"] == "run"]
        for run in runs:
            related.update(dict.fromkeys(self.idx.incoming[run["id"]] + run.get("links", [])))
        tasks = [self.idx.records[i] for i in related if self.idx.records[i]["kind"] == "task"]
        tasks.sort(key=lambda t: (t["date"], t.get("start", "24:00"), t["id"]))
        self.section("Schedule & Dependencies", _table(
            ["Date", "Time", "Task", "Status", "Depends on"],
            ([t["date"], _time(t), self.link(t["id"], title=True), _text(t["status"]),
              self.group(t.get("depends_on", []))] for t in tasks)))
        self.section("Expected Readouts", _text(r.get("readouts", "")))
        self.section("Data Management", _text(r.get("data_plan", "")))
        self.section("Linked Runs", _table(["Date", "Independent repeat", "Run", "Status"],
            ([x["date"], _text(x.get("repeat", "")), self.link(x["id"], title=True),
              _text(x.get("status", ""))] for x in runs)))

    def task(self):
        self.section("Schedule", self.fields([
            ("Date", self.r["date"]), ("Time", _time(self.r)),
            ("Depends on", self.group(self.r.get("depends_on", []))),
            ("Preparation", _text(self.r.get("preparation", "")))]))

    def protocol(self):
        self.section("Protocol Reference", self.fields([
            ("Family", _text(self.r.get("family", ""))),
            ("Version", _text(self.r.get("version", ""))),
            ("Source", _file(self.r.get("source"))),
            ("SHA-256", _text(self.r.get("sha256", "")))]))
        outline = self.r.get("outline")
        if outline:
            rows = []
            for item in outline:
                version = ""
                if item["type"] == "module":
                    version = self.protocol_link(item.get("protocol_id")) or "No version selected"
                rows.append([item["type"].capitalize(), _text(item["title"]), _text(item["scope"]),
                             _text(item["description"]), version])
            self.section("Document Outline", _table(
                ["Type", "Title", "Scope", "Description", "Module version"], rows))
        if self.r.get("steps") or not outline:
            self.section("Steps", _table(["Step", "Reference text"],
                ([str(i), _text(step)] for i, step in enumerate(self.r.get("steps", []), 1))))

    def protocol_link(self, pid):
        if not pid:
            return ""
        return f"{self.link(pid, title=True)} · v{self.idx.records[pid]['version']}"

    def archive_table(self, field, columns, *, optional):
        """Add metadata columns only where the archive includes those values."""
        rows = self.r.get(field, [])
        keys = [key for key in columns if key not in optional or any(row.get(key) for row in rows)]

        def cell(row, key):
            value = row.get(key, "")
            if field == "attempts" and key == "date" and row.get("id"):
                return self.date_link(value)
            if key in {"design_id", "run_id", "construct_id", "culture_id"}:
                return self.link(value)
            return _text(value)

        return _table([columns[key] for key in keys],
                      ([cell(row, key) for key in keys] for row in rows))

    def construct(self):
        self.section("Construct", self.fields([
            ("Project", _text(self.r.get("project", ""))),
            ("Target", _text(self.r.get("target", "")))]))
        self.section("Progress", self.archive_table("attempts", {
            "date": "Date", "id": "Attempt ID", "label": "Attempt", "status": "Status",
            "design_id": "Design archive", "run_id": "Run",
        }, optional={"id", "design_id"}))
        self.section("Candidate Tracking", self.archive_table("candidates", {
            "id": "Clone ID", "attempt_id": "Attempt ID", "label": "Temporary name",
            "status": "Status", "sequence_status": "Sequence status", "benchling_id": "Benchling ID",
            "run_id": "Evidence", "position": "Position", "conclusion": "Conclusion", "storage": "Storage",
        }, optional={"attempt_id", "label", "sequence_status", "benchling_id"}))

    def run(self):
        r = self.r
        assay = r.get("assay", "")
        fields = [("Assay", _text(assay)), ("Design", self.link(r.get("design_id"))),
                  ("Independent repeat", _text(r.get("repeat", ""))),
                  ("Culture", self.group(r.get("culture_ids", []))),
                  ("Protocol", self.protocol_link(r.get("protocol_id")))]
        for key, name, assays in [
            ("antibodies", "Antibodies", {"WB"}),
            ("settings", "Settings", set(_ASSAYS)),
            ("fields_of_view", "Fields of view", {"Imaging", "Analysis"}),
            ("rois", "ROIs", {"Imaging", "Analysis"}),
            ("analysis_version", "Analysis version", {"Analysis"}),
        ]:
            if r.get(key) or not assay or assay in assays:
                fields.append((name, _text(r.get(key, ""))))
        self.section("Run Details", self.fields(fields))
        _, position, heading = _ASSAYS.get(assay, ("", "Position", "Sample Map"))
        self.section(heading, self.archive_table("samples", {
            "position": position, "sample": "Sample", "construct_id": "Construct",
            "benchling_id": "Benchling ID", "culture_id": "Culture", "result": "Result",
        }, optional={"benchling_id"}))
        protocol = self.idx.records.get(r.get("protocol_id"), {})
        actual = {s["step"]: s for s in r.get("steps", [])}
        steps = []
        for i, ref in enumerate(protocol.get("steps", []), 1):
            step = actual.get(i, {})
            steps.append([str(i), _text(ref), _text(step.get("status", "")),
                          _text(step.get("actual", "")), _text(step.get("notes", ""))])
        self.section("Protocol & Execution", _table(
            ["Step", "Reference text", "Status", "Actual", "Notes"], steps))
        self.section("Deviations", _text(r.get("deviations", "")))
        self.section("Result", _text(r.get("result", "")))

    def observation(self):
        branch = self.r.get("culture_id")
        self.section("Culture", self.link(branch, title=True))
        if branch:
            self.timeline_link(branch)
        self.state()

    def state(self):
        self.section("Culture Diary", self.fields(
            [(label, _text(self.r.get(key, ""))) for key, label in [
                ("confluency", "Confluency"), ("morphology", "Morphology"),
                ("action", "Activities performed"), ("next_action", "Next action")]]))

    def timeline_link(self, branch):
        root = self.idx.root[branch]
        nav = f"[Open timeline](../dashboard/index.html#culture/{self.r['id']})"
        if root != branch:
            nav += " · Back to batch " + self.link(root)
        self.parts.append(nav)

    def date_link(self, date):
        day = self.idx.daily.get(date)
        if day:
            self.seen.add(day)
            return f"[{date}](../{_path(self.idx.records[day])})"
        return f"[{date}](../dashboard/index.html#calendar/{date})"

    def culture_table(self, ids, *, daily=False):
        """One row per recorded event or observation, with no inferred measurements."""
        heads = ["Batch / branch", "Entry"] if daily else ["Date", "Batch / entry", "Origin & destination"]
        heads += ["Passage / vessel", "Confluency & morphology", "Action & next", "Files"]
        rows = []
        entries = (self.idx.records[i] for i in ids)
        for entry in sorted(entries, key=self.idx.culture_order):
            rid = entry["id"]
            branch = entry.get("culture_id", rid)
            node = self.idx.records[branch]
            batch = _text(node["batch"])
            event = entry.get("event", "observation").capitalize()
            record = f"{event}<br>{self.link(rid, title=not entry.get('action'))}"
            if daily:
                # The event ID is already the branch link. Observations may be
                # the only record of the day for a previously opened branch.
                batch = _text(node["cell_line"]) + " · " + batch
                if branch != rid:
                    batch += "<br>" + (branch if branch in self.seen else self.link(branch))
                row = [batch, record]
            else:
                route = []
                if branch != rid:
                    route.append("On " + self.link(branch))
                else:
                    if entry.get("parent_id"):
                        route.append("From " + self.link(entry["parent_id"]))
                    destinations = list(self.idx.children[rid])
                    if entry.get("run_id"):
                        destinations.append(entry["run_id"])
                    if destinations:
                        route.append("To " + self.group(destinations))
                row = [self.date_link(entry["date"]), f"{batch} · {record}", "<br>".join(route)]
            actions = [_text(entry["action"])] if entry.get("action") else []
            if entry.get("next_action"):
                actions.append("**Next** " + _text(entry["next_action"]))
            container = [_text(node.get(k, "")) for k in ("passage", "vessel")]
            condition = [_text(entry.get(k, "")) for k in ("confluency", "morphology")]
            rows.append(row + ["<br>".join(filter(None, container)),
                               "<br>".join(filter(None, condition)), "<br>".join(actions), _files(entry)])
        return _table(heads, rows)

    def culture(self):
        r = self.r
        rid = r["id"]
        fields = [(label, _text(r.get(key, ""))) for key, label in [
            ("batch", "Batch"), ("cell_line", "Cell line"), ("event", "Event"),
            ("passage", "Passage"), ("vessel", "Vessel"), ("location", "Location")]]
        self.section("Culture Record", self.fields(fields + [
            ("Parent", self.link(r.get("parent_id"))), ("Run", self.link(r.get("run_id")))]))
        if not self.blank:
            self.timeline_link(rid)
        if rid in self.idx.lineages or self.blank:
            nodes = self.idx.lineages.get(rid, [])
            entries = nodes + [obs for node in nodes for obs in self.idx.observations[node]]
            self.section("Cultivation Log", self.culture_table(entries))
        else:
            self.state()
            if self.idx.children[rid]:
                self.parts.append("**Branches**  " + self.group(self.idx.children[rid]))
            if self.idx.observations[rid]:
                self.section("Daily Observations", self.culture_table(self.idx.observations[rid]))

    def connections(self):
        """Only explicit references define a connection. Navigation links do not."""
        directions = dict.fromkeys(references(self.r), "Outgoing")
        for rid in self.idx.incoming[self.r["id"]]:
            directions[rid] = "Mutual" if rid in directions else "Incoming"
        if directions:
            rows = []
            for rid, direction in directions.items():
                label = rid if rid in self.seen else self.link(rid, title=True)
                rows.append([direction, self.idx.records[rid]["date"], label])
            self.parts.extend(["**Record connections**", _table(["Direction", "Date", "Record"], rows)])

    def render(self):
        r = self.r
        kind = r["kind"]
        names = {"design": "Experiment Plan", "daily": "Daily Lab Note", "task": "Task",
                 "protocol": "Protocol", "construct": "Construct", "culture": "Culture",
                 "observation": "Observation", "run": "Experiment Run"}
        if r.get("assay") in _ASSAYS:
            names["run"] = _ASSAYS[r["assay"]][0]
        title = r["date"] if kind == "daily" else _text(r["title"])
        self.parts.append(f"# {names[kind]} | {title}")
        meta = [r["id"] or "Record ID"]
        meta.append(_text(r["title"]) if kind == "daily" else r["date"])
        if r.get("status") or self.blank:
            meta.append(_text(r.get("status", "Status")))
        self.parts.append(" · ".join(meta))
        getattr(self, kind)()
        if r.get("notes") or self.blank:
            self.parts.append("**Notes**  " + (_text(r.get("notes", "")) or "—"))
        if kind != "daily" and r["id"] not in self.idx.lineages and (r.get("attachments") or self.blank):
            self.parts += ["**Attachments**", _bullets(map(_file, r.get("attachments", [])))]
        if self.blank:
            self.parts.append("**Related records**  —")
        else:
            self.parts.append("---")
            self.connections()
            nav = f"[Open in LabNote](../dashboard/index.html#record/{r['id']})"
            daily = self.idx.daily.get(r["date"])
            if not daily:
                nav += " · Calendar " + self.date_link(r["date"])
            elif daily != r["id"] and daily not in self.seen:
                nav += " · " + self.link(daily, title=True)
            self.parts.append(nav)
        return "\n\n".join(self.parts) + "\n"


def render(records: dict[str, dict]) -> dict[str, str]:
    """Return a mapping of notebook-relative paths to generated Markdown."""
    index = _Index(records)
    return {_path(rec): _Page(index, rec).render() for rec in records.values()}


def blank_templates() -> dict[str, str]:
    """Keep the public, empty templates in sync with the private views."""
    index = _Index({})
    base = {"id": "", "title": "Title", "date": "YYYY-MM-DD"}
    kinds = ("daily", "design", "task", "protocol", "construct", "culture", "observation", "run")
    pages = {f"{kind}.md": _Page(index, dict(base, kind=kind)).render() for kind in kinds}
    for assay in _ASSAYS:
        pages[assay.lower() + ".md"] = _Page(index, dict(base, kind="run", assay=assay)).render()
    return pages
