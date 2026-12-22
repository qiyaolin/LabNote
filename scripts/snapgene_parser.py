"""Read-only local SnapGene (.dna) binary TLV parser for LabNote experiment planning.

Treats all file content strictly as untrusted data. Zero external dependencies.
Extracts plasmid length, topology, GC%, annotated features, primers, and cloning history
(parent templates, PCR primers, restriction enzymes, and assembly fragments) to assist
planning without ever modifying or uploading the source file.
"""
from __future__ import annotations

import json
import re
import struct
import sys
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path

MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_XML_BYTES = 20 * 1024 * 1024
MAX_PACKETS = 512


def _safe_xml(raw: bytes) -> ET.Element | None:
    if not raw or len(raw) > MAX_XML_BYTES:
        return None
    text = raw.decode("utf-8", errors="replace").lstrip("\ufeff \t\r\n")
    if not text.startswith("<"):
        return None
    # Reject DTD/entity declarations defensively.
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", text, re.I):
        raise ValueError("Unsupported XML declaration in SnapGene packet.")
    try:
        return ET.fromstring(text)
    except ET.ParseError:
        return None


def _maybe_inflate(data: bytes) -> bytes:
    if len(data) >= 2 and data[0] == 0x78 and data[1] in (0x01, 0x5E, 0x9C, 0xDA):
        try:
            decomp = zlib.decompressobj()
            out = decomp.decompress(data, MAX_XML_BYTES + 1)
            if len(out) <= MAX_XML_BYTES:
                return out
        except zlib.error:
            pass
    return data


def _parse_range(spec: str) -> tuple[int, int, int] | None:
    m = re.match(r"^\s*(\d+)\s*-\s*(\d+)\s*$", spec or "")
    if not m:
        return None
    start, end = int(m.group(1)), int(m.group(2))
    length = (end - start + 1) if end >= start else 0
    return start, end, length


def _extract_features(root: ET.Element) -> list[dict]:
    out = []
    for feat in root.findall(".//Feature"):
        name = (feat.attrib.get("name") or "").strip()
        ftype = (feat.attrib.get("type") or "").strip()
        segs = feat.findall("Segment")
        total_len = 0
        first_start = None
        last_end = None
        for seg in segs:
            parsed = _parse_range(seg.attrib.get("range", ""))
            if parsed:
                s, e, ln = parsed
                if first_start is None:
                    first_start = s
                last_end = e
                total_len += ln
        if name or total_len:
            out.append({
                "name": name,
                "type": ftype,
                "start": first_start,
                "end": last_end,
                "lengthBp": total_len,
            })
    return out


def _extract_primers(root: ET.Element) -> list[dict]:
    out = []
    for pr in root.findall(".//Primer"):
        name = (pr.attrib.get("name") or "").strip()
        seq = (pr.attrib.get("sequence") or "").strip().upper()
        sites = []
        seen = set()
        for bs in pr.findall("BindingSite"):
            loc = bs.attrib.get("location", "")
            tm = bs.attrib.get("meltingTemperature") or bs.attrib.get("meltedTemperature") or ""
            strand = bs.attrib.get("boundStrand", "")
            tm_val = float(tm) if re.fullmatch(r"\d+(?:\.\d+)?", tm) else None
            key = (loc, strand, tm_val)
            if key in seen:
                continue
            seen.add(key)
            sites.append({"location": loc, "strand": strand, "tm": tm_val})
        sites.sort(key=lambda s: -(s["tm"] or 0.0))
        if name or seq:
            out.append({
                "name": name,
                "lengthNt": len(seq),
                "sequence": seq,
                "primaryTm": sites[0]["tm"] if sites else None,
                "bindingSites": sites,
            })
    return out


def _extract_history_node(node: ET.Element, depth: int = 0) -> dict:
    if depth > 12:
        return {"name": node.attrib.get("name", ""), "truncated": True}
    entry: dict = {
        "name": (node.attrib.get("name") or "").strip(),
        "operation": (node.attrib.get("operation") or "").strip(),
        "type": (node.attrib.get("type") or "").strip(),
    }
    seq_len = node.attrib.get("seqLen")
    if seq_len and seq_len.isdigit():
        entry["lengthBp"] = int(seq_len)

    # Collect primers from <Oligo>, <Primers>/<Primer>, and direct <Primer>
    primers = []
    oligos = []
    for ol in node.findall("./Oligo"):
        oname = (ol.attrib.get("name") or "").strip()
        oseq = (ol.attrib.get("sequence") or "").strip()
        if oname and oname not in primers:
            primers.append(oname)
        if oname or oseq:
            oligos.append({"name": oname, "sequence": oseq, "lengthNt": len(oseq)})
    for pr in node.findall("./Primers/Primer") + node.findall("./Primer"):
        pname = (pr.attrib.get("name") or "").strip()
        if pname and pname not in primers:
            primers.append(pname)

    enzymes = []
    for tag in ("Enzyme", "LeftEnzyme", "RightEnzyme"):
        for ez in node.findall(f"./{tag}") + node.findall(f"./InputSummary/{tag}"):
            ename = (ez.attrib.get("name") or (ez.text or "")).strip()
            if ename and ename not in enzymes:
                enzymes.append(ename)

    # Preserve ordered InputSummary entries (SnapGene aligns InputSummary[i] with child Node[i]).
    summaries = []
    for summary in node.findall("./InputSummary"):
        item = dict(summary.attrib)
        summaries.append(item)
        for k, v in item.items():
            if "enzyme" in k.lower() and v.strip() and v.strip() not in enzymes:
                enzymes.append(v.strip())
            if "primer" in k.lower() and v.strip() and v.strip() not in primers:
                primers.append(v.strip())

    # Capture direct feature names on intermediate fragment nodes (e.g., gene name on Fragment 1)
    feat_names = [
        (f.attrib.get("name") or "").strip()
        for f in node.findall("./Features/Feature")
        if (f.attrib.get("name") or "").strip()
    ]

    if primers:
        entry["primers"] = primers
    if oligos:
        entry["oligos"] = oligos
    if enzymes:
        entry["enzymes"] = enzymes
    if summaries:
        entry["inputSummaries"] = summaries
    if feat_names:
        entry["featureHints"] = feat_names

    children = [_extract_history_node(ch, depth + 1) for ch in node.findall("./Node")]
    if children:
        entry["inputs"] = children
    return entry


def _extract_history(root: ET.Element) -> dict | None:
    top = root.find("./Node") if root.tag == "HistoryTree" else root.find(".//HistoryTree/Node")
    if top is None and root.tag == "Node":
        top = root
    return _extract_history_node(top) if top is not None else None


def _summarize_cloning(parsed: dict) -> dict:
    """Derive planning-ready construct/backbone/fragment hints without inventing missing bench values."""
    hist = parsed.get("history")
    assembly_method = "gibson"
    backbones = []
    fragments = []

    if hist:
        op = (hist.get("operation") or "").lower()
        if "ligat" in op or "restrict" in op:
            assembly_method = "ligation"
        elif "gibson" in op or "hifi" in op or "in-fusion" in op:
            assembly_method = "gibson"
        summaries = hist.get("inputSummaries", [])
        children = hist.get("inputs", [])
        for idx, child in enumerate(children):
            cop = (child.get("operation") or "").lower()
            clen = child.get("lengthBp")
            cname = child.get("name") or ""
            sub_inputs = child.get("inputs", [])
            parents = [p.get("name", "") for p in sub_inputs if p.get("name")]
            summ = summaries[idx] if idx < len(summaries) else {}
            manip = (summ.get("manipulation") or "").lower()

            if manip == "replace" or "digest" in cop or "restrict" in cop or child.get("enzymes"):
                enz = list(child.get("enzymes", []))
                for k in ("name1", "name2"):
                    v = (summ.get(k) or "").strip()
                    if v and v not in enz:
                        enz.append(v)
                total_bp = clen or 0
                lin_bp = clen
                stuffer_bp = 0
                v1 = summ.get("val1")
                v2 = summ.get("val2")
                if manip == "replace" and total_bp and v1 and v2 and v1.isdigit() and v2.isdigit():
                    p1, p2 = int(v1), int(v2)
                    if p2 > p1:
                        stuffer_bp = p2 - p1
                        lin_bp = total_bp - stuffer_bp
                    elif p1 > p2:
                        lin_bp = p1 - p2
                        stuffer_bp = total_bp - lin_bp
                bb_entry = {
                    "name": parents[0] if parents else cname,
                    "lengthBp": lin_bp,
                    "sourceType": "digest",
                    "enzymes": enz,
                }
                if total_bp and lin_bp and total_bp > lin_bp:
                    bb_entry["totalPlasmidBp"] = total_bp
                    bb_entry["excisedStufferBp"] = stuffer_bp
                backbones.append(bb_entry)
            elif "amplify" in cop or "pcr" in cop or child.get("primers") or manip == "overlapandinsert":
                pr = list(child.get("primers", []))
                if not pr:
                    for sub in sub_inputs:
                        for pn in sub.get("primers", []):
                            if pn not in pr:
                                pr.append(pn)
                frag_entry = {
                    "name": cname,
                    "lengthBp": clen,
                    "templateName": parents[0] if parents else "",
                    "primerF": pr[0] if len(pr) >= 1 else "",
                    "primerR": pr[1] if len(pr) >= 2 else "",
                }
                if child.get("featureHints"):
                    frag_entry["featureHints"] = child["featureHints"]
                fragments.append(frag_entry)
            elif clen:
                fragments.append({
                    "name": cname,
                    "lengthBp": clen,
                    "templateName": parents[0] if parents else "",
                    "primerF": "",
                    "primerR": "",
                    "roleUncertain": True,
                })

    missing = [
        "Stock concentrations (ng/µL) for templates and backbones",
        "Desired PCR annealing temperatures / gradient (e.g., 52/56°C)",
        "Scheduled experiment dates per module",
        "Antibiotic resistance plate & whether Midiprep is needed",
    ]
    if not backbones:
        missing.insert(0, "Backbone identity, linearized length (bp), and preparation method (digest / ready / PCR)")
    if not fragments:
        missing.insert(0, "Fragment boundaries, lengths (bp), templates, and F/R primer pairs (not explicitly present in HistoryTree)")

    return {
        "constructName": parsed["name"],
        "wholePlasmidBp": parsed["lengthBp"],
        "topology": parsed["topology"],
        "gcPercent": parsed["gcPercent"],
        "suggestedHighGC": (parsed["gcPercent"] or 0) >= 62.0,
        "assemblyMethodHint": assembly_method,
        "detectedBackbones": backbones,
        "detectedFragments": fragments,
        "missingForPlan": missing,
    }


def parse_dna_file(path: str | Path) -> dict:
    """Parse one local SnapGene .dna file safely and return structured read-only facts."""
    p = Path(path).expanduser()
    if not p.is_file() or p.is_symlink():
        raise ValueError(f"SnapGene file not found or unsupported symlink: {path}")
    if p.suffix.lower() != ".dna":
        raise ValueError(f"Expected a .dna file: {path}")
    size = p.stat().st_size
    if size < 14 or size > MAX_FILE_BYTES:
        raise ValueError(f"SnapGene file size out of supported range: {size} bytes")

    raw = p.read_bytes()
    pos = 0
    packet_count = 0
    has_cookie = False
    seq_len = 0
    topology = "unknown"
    strandedness = "unknown"
    gc_percent = None
    features: list[dict] = []
    primers: list[dict] = []
    history: dict | None = None
    notes_desc = ""
    custom_label = ""
    packet_types: list[int] = []

    while pos + 5 <= len(raw) and packet_count < MAX_PACKETS:
        ptype = raw[pos]
        plen = struct.unpack(">I", raw[pos + 1:pos + 5])[0]
        pos += 5
        if pos + plen > len(raw):
            raise ValueError("Truncated SnapGene packet.")
        payload = raw[pos:pos + plen]
        pos += plen
        packet_count += 1
        packet_types.append(ptype)

        if ptype == 0x09:
            if not payload.startswith(b"SnapGene"):
                raise ValueError("Not a valid SnapGene .dna header.")
            has_cookie = True
        elif ptype == 0x00 and plen >= 1:
            flags = payload[0]
            topology = "circular" if (flags & 0x01) else "linear"
            strandedness = "double" if (flags & 0x02) else "single"
            seq = payload[1:].decode("ascii", errors="ignore").upper()
            seq_len = len(seq)
            if seq_len:
                gc = sum(1 for c in seq if c in ("G", "C"))
                gc_percent = round(gc * 100.0 / seq_len, 1)
        else:
            xml_bytes = _maybe_inflate(payload)
            root = _safe_xml(xml_bytes)
            if root is None:
                continue
            tag = root.tag
            if tag == "Features" or ptype == 0x0A:
                features.extend(_extract_features(root))
            elif tag == "Primers" or ptype == 0x05:
                primers.extend(_extract_primers(root))
            elif tag in ("HistoryTree", "Node") or ptype == 0x07:
                parsed_hist = _extract_history(root)
                if parsed_hist:
                    history = parsed_hist
            elif tag == "Notes" or ptype == 0x06:
                desc = root.findtext("Description") or ""
                label = root.findtext("CustomMapLabel") or ""
                if desc.strip():
                    notes_desc = desc.strip()[:500]
                if label.strip():
                    custom_label = label.strip()[:120]

    if not has_cookie:
        raise ValueError("Missing SnapGene header packet.")

    result = {
        "file": str(p.resolve()),
        "basename": p.name,
        "name": custom_label or p.stem,
        "lengthBp": seq_len,
        "topology": topology,
        "strandedness": strandedness,
        "gcPercent": gc_percent,
        "description": notes_desc,
        "primers": primers,
        "features": features,
        "history": history,
        "packetTypes": sorted(set(packet_types)),
    }
    result["planningSummary"] = _summarize_cloning(result)
    return result


def main(argv=None):
    paths = (argv if argv is not None else sys.argv[1:])
    if not paths:
        print(json.dumps({"error": "Provide one or more .dna file paths."}), file=sys.stderr)
        return 2
    try:
        items = [parse_dna_file(p) for p in paths]
        print(json.dumps({"files": items}, ensure_ascii=False, indent=2))
        return 0
    except ValueError as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
