"""Modular executable experiment plans: validation, biochemical calculations, and English notes."""
from __future__ import annotations

import copy
import math
import re
from collections import defaultdict
from pathlib import PureWindowsPath

import journal
import model
import planner_attachments


MODULE_TYPES = (
    "pcr_setup",
    "thermocycler",
    "digestion",
    "gel_extraction",
    "assembly",
    "transformation",
    "miniprep",
    "sequencing",
    "midiprep",
)

PCR_PRESETS = {
    "gibson_2stage": {
        "id": "gibson_2stage",
        "name": "Gibson 2-stage PCR (5 + 20 cycles)",
        "initTemp": 98,
        "initSec": 120,
        "stage1Cycles": 5,
        "stage1DenatTemp": 98,
        "stage1DenatSec": 20,
        "stage1AnnealSec": 30,
        "stage2Cycles": 20,
        "stage2DenatTemp": 98,
        "stage2DenatSec": 20,
        "extTemp": 72,
        "finalExtSec": 600,
        "holdTemp": 4,
    },
    "q5_routine": {
        "id": "q5_routine",
        "name": "NEB Q5 Routine 3-step (30 cycles)",
        "initTemp": 98,
        "initSec": 30,
        "stage1Cycles": 30,
        "stage1DenatTemp": 98,
        "stage1DenatSec": 10,
        "stage1AnnealSec": 20,
        "stage2Cycles": 0,
        "stage2DenatTemp": 98,
        "stage2DenatSec": 10,
        "extTemp": 72,
        "finalExtSec": 120,
        "holdTemp": 4,
    },
}

SEQ_STATUSES = ("not_sent", "awaiting", "received_pending", "confirmed")
BACKBONE_SOURCES = ("digest", "ready", "pcr")
MIX_MODES = ("by_template", "common_base", "per_fragment")
ASSEMBLY_METHODS = ("gibson", "ligation")


def _text(value, limit=120, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"请检查必填文本和长度上限（{limit} 字符）。")
    if any(ord(c) < 32 for c in value):
        raise ValueError("请使用单行文字。")
    return value.strip()


def _key(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_:-]{1,64}", value):
        raise ValueError("缺少有效标识。")
    return value


def _day(value):
    return journal.day(value) if value else None


def _flag(value, default=False):
    if value is None:
        return default
    if type(value) is not bool:
        raise ValueError("请明确选择布尔状态。")
    return value


def _num(value, *, minimum=0.0, maximum=1e7, required=True, default=0.0):
    if value is None or value == "":
        if required:
            raise ValueError("请输入有效的数值。")
        return default
    if type(value) is bool or not isinstance(value, (int, float)):
        raise ValueError("请输入有效的数值。")
    num = float(value)
    if not math.isfinite(num) or num < minimum or num > maximum:
        raise ValueError(f"数值需在 {minimum} 至 {maximum} 之间。")
    return num


def _decimal_str(value, limit=24):
    text = _text(value if value is not None else "", limit, False)
    if text and not re.fullmatch(r"[+-]?(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)", text):
        raise ValueError("请输入有效的数字或留空。")
    return text.replace(",", ".")


def _temps(value):
    if not isinstance(value, list) or not 1 <= len(value) <= 12:
        raise ValueError("每个片段需指定 1 至 12 个退火温度（°C）。")
    cleaned = []
    for item in value:
        t = round(_num(item, minimum=35, maximum=85), 1)
        cleaned.append(int(t) if t.is_integer() else t)
    return cleaned


def _str_list(value, *, limit=80, max_items=40):
    if not isinstance(value, list) or len(value) > max_items:
        raise ValueError("列表项数量超出限制。")
    out = []
    for item in value:
        s = _text(item, limit, False)
        if s:
            out.append(s)
    return out


def _clean_objects(raw):
    if not isinstance(raw, dict):
        raise ValueError("缺少实验对象定义。")
    raw_bbs = raw.get("backbones", [])
    raw_frags = raw.get("fragments", [])
    raw_cts = raw.get("constructs", [])
    if not all(isinstance(x, list) and len(x) <= 100 for x in (raw_bbs, raw_frags, raw_cts)):
        raise ValueError("实验对象列表格式无效。")

    backbones = []
    bb_ids = set()
    for b in raw_bbs:
        if not isinstance(b, dict):
            raise ValueError("载体定义无效。")
        bid = _key(b.get("id"))
        if bid in bb_ids:
            raise ValueError("载体标识重复。")
        bb_ids.add(bid)
        src = b.get("sourceType", "digest")
        if src not in BACKBONE_SOURCES:
            raise ValueError("请选择有效的载体制备方式。")
        enzymes = _str_list(b.get("enzymes", []), limit=40, max_items=8)
        length_bp = int(round(_num(b.get("lengthBp"), minimum=1, maximum=500000)))
        total_bp_raw = b.get("totalPlasmidBp")
        total_bp = int(round(_num(total_bp_raw, minimum=0, maximum=500000, required=False, default=0)))
        backbones.append({
            "id": bid,
            "name": _text(b.get("name"), 120),
            "sourceType": src,
            "lengthBp": length_bp,
            "totalPlasmidBp": total_bp if total_bp >= length_bp else 0,
            "stockConc": _num(b.get("stockConc"), minimum=0, maximum=100000, required=False, default=0),
            "targetInputNg": _num(b.get("targetInputNg"), minimum=0, maximum=100000, required=False, default=2000),
            "enzymes": enzymes,
            "buffer": _text(b.get("buffer", "rCutSmart (10X)"), 80, False) or "rCutSmart (10X)",
            "reactionVol": _num(b.get("reactionVol"), minimum=5, maximum=500, required=False, default=50),
            "enzymeVol": _num(b.get("enzymeVol"), minimum=0.1, maximum=50, required=False, default=1.0),
            "incubateTemp": _text(b.get("incubateTemp", "37°C"), 32, False) or "37°C",
            "incubateTime": _text(b.get("incubateTime", "1 h"), 32, False) or "1 h",
            "primerF": _text(b.get("primerF", ""), 64, False),
            "primerR": _text(b.get("primerR", ""), 64, False),
            "annealingTemps": _temps(b.get("annealingTemps", [54, 58])) if src == "pcr" else [54, 58],
            "highGC": _flag(b.get("highGC"), False),
        })

    fragments = []
    frag_ids = set()
    for f in raw_frags:
        if not isinstance(f, dict):
            raise ValueError("片段定义无效。")
        fid = _key(f.get("id"))
        if fid in frag_ids:
            raise ValueError("片段标识重复。")
        frag_ids.add(fid)
        fragments.append({
            "id": fid,
            "name": _text(f.get("name"), 120),
            "lengthBp": int(round(_num(f.get("lengthBp"), minimum=1, maximum=200000))),
            "templateName": _text(f.get("templateName", ""), 80, False),
            "templateConc": _num(f.get("templateConc"), minimum=0, maximum=100000, required=False, default=500),
            "templateInputNg": _num(f.get("templateInputNg"), minimum=0, maximum=5000, required=False, default=500),
            "primerF": _text(f.get("primerF", ""), 64, False),
            "primerR": _text(f.get("primerR", ""), 64, False),
            "annealingTemps": _temps(f.get("annealingTemps", [54, 58])),
            "highGC": _flag(f.get("highGC"), False),
        })

    constructs = []
    ct_ids = set()
    for c in raw_cts:
        if not isinstance(c, dict):
            raise ValueError("构建体定义无效。")
        cid = _key(c.get("id"))
        if cid in ct_ids:
            raise ValueError("构建体标识重复。")
        ct_ids.add(cid)
        bb_id = c.get("backboneId") or ""
        if bb_id and bb_id not in bb_ids:
            raise ValueError("构建体引用了不存在的载体。")
        fids = c.get("fragmentIds", [])
        if not isinstance(fids, list) or len(fids) > 20 or any(fid not in frag_ids for fid in fids):
            raise ValueError("构建体引用了不存在的片段。")
        design_file = _text(c.get("designFile", ""), 2048, False)
        if design_file:
            model.validate_path(design_file, "SnapGene")
            if PureWindowsPath(design_file).suffix.lower() != ".dna":
                raise ValueError("SnapGene 文件请填写 .dna 文件名或本地路径，也可以留空。")
        method = c.get("assemblyMethod", "gibson")
        if method not in ASSEMBLY_METHODS:
            raise ValueError("请选择有效的组装方式（Gibson 或 Ligation）。")
        seq_status = c.get("seqStatus", "not_sent")
        if seq_status not in SEQ_STATUSES:
            raise ValueError("测序状态无效。")
        constructs.append({
            "id": cid,
            "name": _text(c.get("name"), 120),
            "designId": _text(c.get("designId", cid), 64, False) or cid,
            "designLabel": _text(c.get("designLabel", "v1"), 80, False),
            "designFile": design_file,
            "backboneId": bb_id,
            "fragmentIds": list(dict.fromkeys(fids)),
            "assemblyMethod": method,
            "antibiotic": _text(c.get("antibiotic", "Ampicillin"), 64, False) or "Ampicillin",
            "needsMidiprep": _flag(c.get("needsMidiprep"), False),
            "seqStatus": seq_status,
            "confirmedCandidate": _text(c.get("confirmedCandidate", ""), 64, False),
            "benchlingId": _text(c.get("benchlingId", ""), 64, False),
            "sufficientForUse": _flag(c.get("sufficientForUse"), False),
        })

    return {"constructs": constructs, "backbones": backbones, "fragments": fragments}


def _clean_presets(raw):
    presets = copy.deepcopy(PCR_PRESETS)
    if isinstance(raw, dict):
        for pid, item in raw.items():
            if not isinstance(item, dict):
                continue
            key = _key(pid)
            presets[key] = {
                "id": key,
                "name": _text(item.get("name", key), 100),
                "initTemp": _num(item.get("initTemp", 98), minimum=80, maximum=100),
                "initSec": int(round(_num(item.get("initSec", 30), minimum=0, maximum=1200))),
                "stage1Cycles": int(round(_num(item.get("stage1Cycles", 30), minimum=1, maximum=50))),
                "stage1DenatTemp": _num(item.get("stage1DenatTemp", 98), minimum=80, maximum=100),
                "stage1DenatSec": int(round(_num(item.get("stage1DenatSec", 15), minimum=1, maximum=600))),
                "stage1AnnealSec": int(round(_num(item.get("stage1AnnealSec", 20), minimum=1, maximum=600))),
                "stage2Cycles": int(round(_num(item.get("stage2Cycles", 0), minimum=0, maximum=50))),
                "stage2DenatTemp": _num(item.get("stage2DenatTemp", 98), minimum=80, maximum=100),
                "stage2DenatSec": int(round(_num(item.get("stage2DenatSec", 20), minimum=1, maximum=600))),
                "extTemp": _num(item.get("extTemp", 72), minimum=50, maximum=80),
                "finalExtSec": int(round(_num(item.get("finalExtSec", 120), minimum=0, maximum=1800))),
                "holdTemp": _num(item.get("holdTemp", 4), minimum=4, maximum=25),
            }
    return presets


def _clean_config(mod_type, raw):
    cfg = raw if isinstance(raw, dict) else {}
    if mod_type == "pcr_setup":
        mix_mode = cfg.get("mixMode", "by_template")
        if mix_mode not in MIX_MODES:
            raise ValueError("Mastermix 合并模式无效。")
        return {
            "polymerase": _text(cfg.get("polymerase", "Q5 High-Fidelity (NEB M0491)"), 100, False) or "Q5 High-Fidelity (NEB M0491)",
            "reactionVol": _num(cfg.get("reactionVol", 50), minimum=10, maximum=200),
            "excessPct": _num(cfg.get("excessPct", 10), minimum=0, maximum=50),
            "mixMode": mix_mode,
            "premixPrimers": _flag(cfg.get("premixPrimers"), True),
            "dilutionHint": _text(cfg.get("dilutionHint", "Dilute primers from 100 µM to 10 µM; dilute template DNA as needed (< 1,000 ng per reaction)."), 300, False),
        }
    if mod_type == "thermocycler":
        presets = _clean_presets(cfg.get("presets"))
        default_preset = cfg.get("defaultPreset", "gibson_2stage")
        if default_preset not in presets:
            default_preset = "gibson_2stage"
        overrides = {}
        raw_ov = cfg.get("fragmentOverrides", {})
        if isinstance(raw_ov, dict):
            num_bounds = {
                "initTemp": (80, 100), "initSec": (0, 1200),
                "stage1Cycles": (1, 50), "stage1DenatTemp": (80, 100),
                "stage1DenatSec": (1, 600), "stage1AnnealSec": (1, 600),
                "stage2Cycles": (0, 50), "stage2DenatTemp": (80, 100),
                "stage2DenatSec": (1, 600), "extTemp": (50, 80),
                "extSec": (5, 1800), "finalExtSec": (0, 1800), "holdTemp": (4, 25),
            }
            for fid, entry in raw_ov.items():
                if isinstance(entry, dict):
                    clean = {}
                    if entry.get("presetId") in presets:
                        clean["presetId"] = entry["presetId"]
                    for field, (lo, hi) in num_bounds.items():
                        if entry.get(field) not in (None, ""):
                            val = _num(entry[field], minimum=lo, maximum=hi)
                            clean[field] = int(round(val)) if field.endswith(("Sec", "Cycles")) else round(val, 1)
                    if clean:
                        overrides[_key(fid)] = clean
        return {
            "presets": presets,
            "defaultPreset": default_preset,
            "extRateSecPerKb": _num(cfg.get("extRateSecPerKb", 30), minimum=10, maximum=120),
            "groupThresholdSec": int(round(_num(cfg.get("groupThresholdSec", 25), minimum=0, maximum=600))),
            "fragmentOverrides": overrides,
        }
    if mod_type == "digestion":
        purpose = cfg.get("purpose", "backbone")
        if purpose not in ("backbone", "diagnostic"):
            raise ValueError("酶切用途无效。")
        expected_bands = {}
        if isinstance(cfg.get("expectedBands"), dict):
            for cid, bands in cfg["expectedBands"].items():
                if isinstance(bands, list) and len(bands) <= 20:
                    cleaned = [int(round(_num(b, minimum=1, maximum=500000))) for b in bands if b not in (None, "")]
                    if cleaned:
                        expected_bands[_key(cid)] = sorted(cleaned, reverse=True)
        return {
            "purpose": purpose,
            "note": _text(cfg.get("note", "Check enzyme volume and incubation temperature on NEB when using non-37°C enzymes."), 300, False),
            "diagnosticEnzymes": _str_list(cfg.get("diagnosticEnzymes", ["EcoRI-HF", "BamHI-HF"] if purpose == "diagnostic" else []), limit=40, max_items=6),
            "reactionVol": _num(cfg.get("reactionVol", 10 if purpose == "diagnostic" else 50), minimum=5, maximum=200),
            "targetInputNg": _num(cfg.get("targetInputNg", 300), minimum=10, maximum=20000),
            "enzymeVol": _num(cfg.get("enzymeVol", 0.3 if purpose == "diagnostic" else 1.0), minimum=0.1, maximum=20),
            "excessPct": _num(cfg.get("excessPct", 10), minimum=0, maximum=50),
            "buffer": _text(cfg.get("buffer", "rCutSmart (10X)"), 80, False) or "rCutSmart (10X)",
            "incubateTemp": _text(cfg.get("incubateTemp", "37°C"), 32, False) or "37°C",
            "incubateTime": _text(cfg.get("incubateTime", "30 min" if purpose == "diagnostic" else "1 h"), 32, False) or "30 min",
            "expectedBands": expected_bands,
            "constructIds": _str_list(cfg.get("constructIds", []), limit=64, max_items=100),
        }
    if mod_type == "gel_extraction":
        purpose = cfg.get("purpose", "extraction")
        if purpose not in ("extraction", "diagnostic"):
            raise ValueError("电泳用途无效。")
        ladder = cfg.get("ladder", "1kb_plus")
        if ladder not in ("1kb_plus", "100bp"):
            ladder = "1kb_plus"
        raw_empty = cfg.get("emptyAfter", [])
        empty_after = []
        if isinstance(raw_empty, list):
            for entry in raw_empty[:16]:
                if isinstance(entry, str) and entry.strip():
                    empty_after.append(_text(entry, 80))
        return {
            "purpose": purpose,
            "ladder": ladder,
            "gelPct": _num(cfg.get("gelPct", 1.0), minimum=0.5, maximum=4.0),
            "showRatios": _flag(cfg.get("showRatios"), False),
            "emptyAfter": empty_after,
        }
    if mod_type == "assembly":
        g_raw = cfg.get("gibson", {}) if isinstance(cfg.get("gibson"), dict) else {}
        l_raw = cfg.get("ligation", {}) if isinstance(cfg.get("ligation"), dict) else {}
        per_ct = {}
        if isinstance(cfg.get("perConstruct"), dict):
            for cid, entry in cfg["perConstruct"].items():
                if isinstance(entry, dict):
                    per_ct[_key(cid)] = {
                        "totalVol": _num(entry.get("totalVol", 10), minimum=2, maximum=100),
                        "masterMixVol": _num(entry.get("masterMixVol", 3), minimum=0.5, maximum=50),
                        "vectorNg": _num(entry.get("vectorNg", 50), minimum=1, maximum=2000),
                        "molarRatio": _num(entry.get("molarRatio", 3), minimum=0.5, maximum=20),
                    }
        return {
            "gibson": {
                "totalVol": _num(g_raw.get("totalVol", 10), minimum=2, maximum=100),
                "masterMixVol": _num(g_raw.get("masterMixVol", 3), minimum=0.5, maximum=50),
                "vectorNg": _num(g_raw.get("vectorNg", 50), minimum=1, maximum=2000),
                "molarRatio": _num(g_raw.get("molarRatio", 3), minimum=0.5, maximum=20),
                "pipetteMin": _num(g_raw.get("pipetteMin", 0.2), minimum=0.05, maximum=5),
            },
            "ligation": {
                "totalVol": _num(l_raw.get("totalVol", 10), minimum=2, maximum=100),
                "bufferVol": _num(l_raw.get("bufferVol", 1), minimum=0.2, maximum=20),
                "ligaseVol": _num(l_raw.get("ligaseVol", 0.5), minimum=0.1, maximum=10),
                "vectorNg": _num(l_raw.get("vectorNg", 50), minimum=1, maximum=2000),
                "molarRatio": _num(l_raw.get("molarRatio", 3), minimum=0.5, maximum=20),
                "pipetteMin": _num(l_raw.get("pipetteMin", 0.2), minimum=0.05, maximum=5),
            },
            "includeNegControl": _flag(cfg.get("includeNegControl"), False),
            "perConstruct": per_ct,
        }
    if mod_type == "transformation":
        return {
            "competentCells": _text(cfg.get("competentCells", "Mach1"), 80, False) or "Mach1",
            "dnaVolUl": _num(cfg.get("dnaVolUl", 2.0), minimum=0.2, maximum=20),
            "recoveryTime": _text(cfg.get("recoveryTime", "45 min at 37°C"), 80, False),
        }
    if mod_type == "miniprep":
        return {
            "defaultColonies": int(round(_num(cfg.get("defaultColonies", 3), minimum=1, maximum=24))),
        }
    if mod_type == "sequencing":
        return {
            "provider": _text(cfg.get("provider", ""), 80, False),
        }
    if mod_type == "midiprep":
        return {}
    return {}


_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


def _clean_gel_photo(raw):
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("实拍胶图数据格式无效。")
    att = raw.get("attachment")
    if not isinstance(att, str) or not planner_attachments.ATTACHMENT_RE.match(att):
        raise ValueError("实拍胶图附件引用无效。")
    orig = _text(raw.get("originalName", att), 180)
    mime = _text(raw.get("mime", "image/png"), 40, False) or "image/png"
    if mime not in ("image/png", "image/jpeg", "image/webp", "image/tiff"):
        mime = "image/png"
    byte_len = int(round(_num(raw.get("bytes", 0), minimum=0, maximum=planner_attachments.MAX_IMAGE_BYTES)))
    rot_raw = raw.get("rotate90", 0)
    rot = int(round(_num(rot_raw, minimum=0, maximum=270)))
    if rot not in (0, 90, 180, 270):
        rot = ((rot // 90) % 4) * 90
    fine = round(_num(raw.get("fineAngle", 0.0), minimum=-15.0, maximum=15.0), 2)
    invert = _flag(raw.get("invert"), False)
    calibrated = _flag(raw.get("calibrated"), False)

    crop_raw = raw.get("crop") if isinstance(raw.get("crop"), dict) else {}
    left = round(_num(crop_raw.get("left", 0.04), minimum=0.0, maximum=0.95), 4)
    right = round(_num(crop_raw.get("right", 0.96), minimum=0.05, maximum=1.0), 4)
    top = round(_num(crop_raw.get("top", 0.06), minimum=0.0, maximum=0.95), 4)
    bottom = round(_num(crop_raw.get("bottom", 0.94), minimum=0.05, maximum=1.0), 4)
    if right - left < 0.05:
        left, right = 0.0, 1.0
    if bottom - top < 0.05:
        top, bottom = 0.0, 1.0

    ticks = []
    if isinstance(raw.get("rulerTicks"), list):
        for i, item in enumerate(raw["rulerTicks"][:16]):
            if not isinstance(item, dict):
                continue
            label = _text(item.get("label", ""), 16, False)
            if not label:
                continue
            tid = item.get("id")
            tid = _key(tid) if isinstance(tid, str) and tid else f"tk_{i + 1}"
            ticks.append({
                "id": tid,
                "label": label,
                "y": round(_num(item.get("y", 0.5), minimum=0.0, maximum=1.0), 4),
            })

    marks = []
    if isinstance(raw.get("marks"), list):
        for i, item in enumerate(raw["marks"][:24]):
            if not isinstance(item, dict):
                continue
            kind = item.get("kind", "arrow")
            if kind not in ("arrow", "cutbox"):
                continue
            mid = item.get("id")
            mid = _key(mid) if isinstance(mid, str) and mid else f"mk_{i + 1}"
            color = item.get("color", "#34d399")
            if not isinstance(color, str) or not _HEX_COLOR_RE.match(color):
                color = "#34d399"
            entry = {
                "id": mid,
                "kind": kind,
                "x": round(_num(item.get("x", 0.5), minimum=0.0, maximum=1.0), 4),
                "y": round(_num(item.get("y", 0.5), minimum=0.0, maximum=1.0), 4),
                "label": _text(item.get("label", ""), 32, False),
                "color": color,
            }
            if kind == "cutbox":
                entry["w"] = round(_num(item.get("w", 0.08), minimum=0.02, maximum=0.6), 4)
                entry["h"] = round(_num(item.get("h", 0.06), minimum=0.02, maximum=0.4), 4)
            marks.append(entry)

    return {
        "attachment": att,
        "originalName": orig,
        "mime": mime,
        "bytes": byte_len,
        "rotate90": rot,
        "fineAngle": fine,
        "invert": invert,
        "calibrated": calibrated,
        "crop": {"left": left, "top": top, "right": right, "bottom": bottom},
        "rulerTicks": ticks,
        "marks": marks,
    }


def _clean_exec(mod_type, raw):
    ex = raw if isinstance(raw, dict) else {}
    overrides = {}
    if isinstance(ex.get("overrides"), dict):
        for k, v in ex["overrides"].items():
            val = _decimal_str(v)
            if val:
                overrides[_key(k)] = val
    done = {}
    if isinstance(ex.get("done"), dict):
        for k, v in ex["done"].items():
            d = _day(v)
            if d:
                done[_key(k)] = d
    result = {"overrides": overrides, "done": done}
    if mod_type == "gel_extraction":
        concs = {}
        if isinstance(ex.get("concentrations"), dict):
            for k, entry in ex["concentrations"].items():
                if isinstance(entry, dict):
                    conc = _decimal_str(entry.get("conc", ""))
                    a280 = _decimal_str(entry.get("a260_280", ""))
                    a230 = _decimal_str(entry.get("a260_230", ""))
                    cut = _text(entry.get("cutFrom", ""), 64, False)
                    cday = _day(entry.get("day"))
                    if conc or a280 or a230 or cut:
                        concs[_key(k)] = {
                            "conc": conc,
                            "a260_280": a280,
                            "a260_230": a230,
                            "cutFrom": cut,
                            "day": cday,
                        }
        result["concentrations"] = concs
        obs = {}
        if isinstance(ex.get("observations"), dict):
            for k, v in ex["observations"].items():
                txt = _text(v, 300, False)
                if txt:
                    obs[_key(k)] = txt
        result["observations"] = obs
        result["gelPhoto"] = _clean_gel_photo(ex.get("gelPhoto"))
    elif mod_type == "miniprep":
        cands = {}
        if isinstance(ex.get("candidates"), dict):
            for cid, rows in ex["candidates"].items():
                if isinstance(rows, list) and len(rows) <= 32:
                    clean_rows = []
                    for row in rows:
                        if isinstance(row, dict):
                            clean_rows.append({
                                "id": _key(row.get("id")),
                                "label": _text(row.get("label", ""), 40, False),
                                "conc": _decimal_str(row.get("conc", "")),
                                "screenOk": _flag(row.get("screenOk"), False),
                                "sentSeq": _flag(row.get("sentSeq"), False),
                                "day": _day(row.get("day")),
                            })
                    cands[_key(cid)] = clean_rows
        result["candidates"] = cands
    elif mod_type == "midiprep":
        concs = {}
        if isinstance(ex.get("concentrations"), dict):
            for cid, entry in ex["concentrations"].items():
                if isinstance(entry, dict):
                    conc = _decimal_str(entry.get("conc", ""))
                    if conc:
                        concs[_key(cid)] = {"conc": conc, "day": _day(entry.get("day"))}
        result["concentrations"] = concs
        obs = {}
        if isinstance(ex.get("observations"), dict):
            for k, v in ex["observations"].items():
                txt = _text(v, 300, False)
                if txt:
                    obs[_key(k)] = txt
        result["observations"] = obs
        result["gelPhoto"] = _clean_gel_photo(ex.get("gelPhoto"))
    return result


def validate_plan(raw, publish, current=None):
    """Validate and normalize a modular executable experiment plan."""
    uid = _key(raw.get("id"))
    title = _text(raw.get("title"), 120)
    objects = _clean_objects(raw.get("objects"))
    raw_mods = raw.get("modules")
    if not isinstance(raw_mods, list) or not 1 <= len(raw_mods) <= 40:
        raise ValueError("计划需包含 1 至 40 个实验模块。")
    modules = []
    seen_mods = set()
    for m in raw_mods:
        if not isinstance(m, dict):
            raise ValueError("模块格式无效。")
        mid = _key(m.get("id"))
        if mid in seen_mods:
            raise ValueError("模块标识重复。")
        seen_mods.add(mid)
        mtype = m.get("type")
        if mtype not in MODULE_TYPES:
            raise ValueError(f"不支持的模块类型：{mtype}")
        day = _day(m.get("day"))
        orig_day = _day(m.get("originalDay")) if current and current.get("status") == "active" else (day if publish else None)
        modules.append({
            "id": mid,
            "type": mtype,
            "title": _text(m.get("title"), 120),
            "day": day,
            "originalDay": orig_day,
            "notes": _text(m.get("notes", ""), 400, False),
            "config": _clean_config(mtype, m.get("config")),
            "exec": _clean_exec(mtype, m.get("exec")),
        })

    if publish and not objects["constructs"]:
        raise ValueError("定稿前请至少定义一个目标构建体。")

    plan = {
        "id": uid,
        "kind": "modular",
        "title": title,
        "status": "active" if (publish or (current and current.get("status") == "active")) else "draft",
        "objects": objects,
        "modules": modules,
    }
    if current and current.get("published"):
        plan["published"] = current["published"]
    if current and "originalSnapshot" in current:
        plan["originalSnapshot"] = current["originalSnapshot"]
    elif publish:
        # Freeze the exact finalized plan before bench measurements and overrides happen.
        snap = copy.deepcopy({"title": title, "objects": objects, "modules": modules})
        for mod in snap["modules"]:
            mod["exec"] = _clean_exec(mod["type"], {})
        plan["originalSnapshot"] = snap
    return plan


# --- Biochemical calculation engine (mirrored in scripts/planner/workbench_engine.js) ---

def _r(value, digits=1):
    return round(float(value) + 1e-12, digits)


def active_fragments(plan):
    used = {fid for c in plan["objects"]["constructs"] for fid in c["fragmentIds"]}
    if not used:
        return list(plan["objects"]["fragments"])
    return [f for f in plan["objects"]["fragments"] if f["id"] in used]


def active_pcr_backbones(plan):
    used = {c["backboneId"] for c in plan["objects"]["constructs"] if c.get("backboneId")}
    bbs = plan["objects"]["backbones"]
    if used:
        bbs = [b for b in bbs if b["id"] in used]
    return [b for b in bbs if b["sourceType"] == "pcr"]


def active_pcr_targets(plan):
    targets = [dict(f, role="fragment") for f in active_fragments(plan)]
    for b in active_pcr_backbones(plan):
        targets.append({
            "id": b["id"],
            "name": b["name"],
            "lengthBp": b["lengthBp"],
            "templateName": b["name"],
            "templateConc": b["stockConc"],
            "templateInputNg": min(b.get("targetInputNg", 500), 1000) if b.get("targetInputNg") else 500,
            "primerF": b.get("primerF", ""),
            "primerR": b.get("primerR", ""),
            "annealingTemps": b.get("annealingTemps", [54, 58]),
            "highGC": b.get("highGC", False),
            "role": "backbone_pcr",
        })
    return targets


def active_digest_backbones(plan):
    used = {c["backboneId"] for c in plan["objects"]["constructs"] if c.get("backboneId")}
    bbs = plan["objects"]["backbones"]
    if used:
        bbs = [b for b in bbs if b["id"] in used]
    return [b for b in bbs if b["sourceType"] == "digest"]


def compute_pcr_groups(plan, module):
    """Group batch PCR targets in real bench pipetting order (water first, polymerase last on ice)."""
    cfg = module["config"]
    vol = float(cfg["reactionVol"])
    excess = 1.0 + float(cfg["excessPct"]) / 100.0
    mode = cfg["mixMode"]
    frags = active_pcr_targets(plan)
    if not frags:
        return []

    def per_tube(f):
        buf = vol / 5.0
        dntp = vol / 50.0
        pf = vol / 20.0
        pr = vol / 20.0
        pol = vol / 100.0
        gc = (vol / 5.0) if f["highGC"] else 0.0
        tpl = (f["templateInputNg"] / f["templateConc"]) if f["templateConc"] > 0 else 0.0
        h2o = max(0.0, vol - (buf + dntp + pf + pr + pol + gc + tpl))
        return {
            "buffer": _r(buf, 2),
            "dntps": _r(dntp, 2),
            "primerF": _r(pf, 2),
            "primerR": _r(pr, 2),
            "template": _r(tpl, 2),
            "polymerase": _r(pol, 2),
            "gcEnhancer": _r(gc, 2),
            "ddH2O": _r(h2o, 2),
            "total": _r(vol, 1),
        }

    buckets = defaultdict(list)
    for f in frags:
        if mode == "per_fragment":
            bkey = (f["id"],)
        elif mode == "common_base":
            bkey = (bool(f["highGC"]),)
        else:  # by_template
            tpl_key = f["templateName"].strip().lower() or f"__solo_{f['id']}"
            bkey = (tpl_key, bool(f["highGC"]))
        buckets[bkey].append(f)

    groups = []
    for idx, (_, items) in enumerate(buckets.items(), 1):
        tubes = sum(len(f["annealingTemps"]) for f in items)
        mult = _r(tubes * excess, 2)
        pts = [per_tube(f) for f in items]
        sample = pts[0]
        same_frag = len(items) == 1
        shared_tpl = mode == "by_template" and bool(items[0]["templateName"].strip()) and all(
            abs(p["template"] - sample["template"]) < 1e-6 for p in pts
        )
        include_primers = same_frag
        include_template = shared_tpl or (same_frag and sample["template"] > 0)

        max_tpl = max(p["template"] for p in pts)
        base_fixed = sample["buffer"] + sample["dntps"] + sample["primerF"] + sample["primerR"] + sample["polymerase"] + sample["gcEnhancer"]
        h2o_per = _r(max(0.0, vol - base_fixed - max_tpl), 2)

        # Real bench pipetting order: ddH2O first -> Buffer -> dNTPs -> GC -> Primers -> Template -> Q5 Polymerase last!
        reagents = [
            {"key": "ddH2O", "name": "ddH2O (add first)", "perTube": h2o_per, "mix": _r(h2o_per * mult, 1)},
            {"key": "buffer", "name": "5X Q5 Reaction Buffer", "perTube": sample["buffer"], "mix": _r(sample["buffer"] * mult, 1)},
            {"key": "dntps", "name": "dNTPs (10 mM)", "perTube": sample["dntps"], "mix": _r(sample["dntps"] * mult, 1)},
        ]
        if sample["gcEnhancer"] > 0:
            reagents.append({"key": "gcEnhancer", "name": "5X Q5 High GC Enhancer", "perTube": sample["gcEnhancer"], "mix": _r(sample["gcEnhancer"] * mult, 1)})
        if include_primers:
            reagents.append({"key": "primerF", "name": f"{items[0]['primerF'] or 'Forward primer'} (10 µM)", "perTube": sample["primerF"], "mix": _r(sample["primerF"] * mult, 2)})
            reagents.append({"key": "primerR", "name": f"{items[0]['primerR'] or 'Reverse primer'} (10 µM)", "perTube": sample["primerR"], "mix": _r(sample["primerR"] * mult, 2)})
        if include_template and sample["template"] > 0:
            reagents.append({"key": "template", "name": f"Template {items[0]['templateName'] or items[0]['name']}", "perTube": sample["template"], "mix": _r(sample["template"] * mult, 2)})
        reagents.append({"key": "polymerase", "name": "Q5 DNA Polymerase (add last, on ice)", "perTube": sample["polymerase"], "mix": _r(sample["polymerase"] * mult, 2)})

        warnings = []
        for f, pt in zip(items, pts):
            if 0 < pt["template"] < 0.2:
                warnings.append(f"{f['name']} template volume ({pt['template']} µL) is below 0.2 µL pipette floor; consider 1:10 dilution.")

        aliquot_per_tube = _r(sum(r["perTube"] for r in reagents), 1)
        mix_total = _r(sum(r["mix"] for r in reagents), 1)

        if same_frag:
            label = items[0]["name"]
        elif shared_tpl:
            label = f"Shared template {items[0]['templateName']} ({len(items)} fragments)"
        else:
            label = f"Batch base Mastermix #{idx}" + (" (High GC)" if items[0]["highGC"] else "")

        groups.append({
            "id": f"G{idx}",
            "label": label,
            "fragments": items,
            "tubes": tubes,
            "multiplier": mult,
            "includePrimers": include_primers,
            "includeTemplate": include_template,
            "reagents": reagents,
            "aliquotPerTube": aliquot_per_tube,
            "mixTotal": mix_total,
            "warnings": warnings,
        })
    return groups


def compute_thermocycler_runtime(preset, ext_sec, temps, ramp_rate=2.5):
    """Calculate exact step hold time and estimated total runtime including thermal ramping."""
    c1 = int(preset["stage1Cycles"])
    c2 = int(preset["stage2Cycles"])
    hold_sec = (
        int(preset["initSec"])
        + c1 * (int(preset["stage1DenatSec"]) + int(preset["stage1AnnealSec"]) + int(ext_sec))
        + c2 * (int(preset["stage2DenatSec"]) + int(ext_sec))
        + int(preset["finalExtSec"])
    )
    mid_ta = (min(temps) + max(temps)) / 2.0 if temps else 55.0
    delta_c = abs(float(preset["initTemp"]) - 25.0)
    delta_c += abs(float(preset["stage1DenatTemp"]) - float(preset["initTemp"]))
    delta_c += c1 * (abs(float(preset["stage1DenatTemp"]) - mid_ta) + abs(float(preset["extTemp"]) - mid_ta))
    if c1 > 1:
        delta_c += (c1 - 1) * abs(float(preset["stage1DenatTemp"]) - float(preset["extTemp"]))
    if c2 > 0:
        delta_c += abs(float(preset["stage2DenatTemp"]) - float(preset["extTemp"]))
        delta_c += c2 * abs(float(preset["stage2DenatTemp"]) - float(preset["extTemp"]))
        if c2 > 1:
            delta_c += (c2 - 1) * abs(float(preset["stage2DenatTemp"]) - float(preset["extTemp"]))
    ramp_sec = int(round(delta_c / max(0.5, float(ramp_rate))))
    return {"holdSec": hold_sec, "rampSec": ramp_sec, "estTotalSec": hold_sec + ramp_sec}


def compute_thermocycler_blocks(plan, module):
    """Group fragments with similar extension time and compatible program into gradient blocks."""
    cfg = module["config"]
    rate = float(cfg["extRateSecPerKb"])
    thresh = int(cfg["groupThresholdSec"])
    presets = cfg["presets"]
    frags = active_pcr_targets(plan)
    program_fields = (
        "initTemp", "initSec", "stage1Cycles", "stage1DenatTemp", "stage1DenatSec",
        "stage1AnnealSec", "stage2Cycles", "stage2DenatTemp", "stage2DenatSec",
        "extTemp", "finalExtSec", "holdTemp",
    )
    enriched = []
    for f in frags:
        ov = cfg.get("fragmentOverrides", {}).get(f["id"], {})
        pid = ov.get("presetId", cfg["defaultPreset"])
        if pid not in presets:
            pid = cfg["defaultPreset"]
        resolved = dict(presets[pid])
        for field in program_fields:
            if field in ov:
                resolved[field] = ov[field]
        sig = tuple(resolved[k] for k in program_fields)
        auto_sec = max(10, int(math.ceil((f["lengthBp"] / 1000.0) * rate / 5.0) * 5))
        ext_sec = int(ov["extSec"]) if "extSec" in ov else auto_sec
        enriched.append({
            "fragment": f,
            "preset": resolved,
            "sig": sig,
            "autoExtSec": auto_sec,
            "extSec": ext_sec,
        })
    enriched.sort(key=lambda x: (x["preset"]["id"], x["extSec"], x["fragment"]["name"]))

    blocks = []
    for entry in enriched:
        placed = False
        for blk in blocks:
            if blk["sig"] == entry["sig"] and abs(entry["extSec"] - blk["minExtSec"]) <= thresh:
                blk["items"].append(entry)
                blk["extSec"] = max(blk["extSec"], entry["extSec"])
                placed = True
                break
        if not placed:
            blocks.append({
                "id": f"TC{len(blocks) + 1}",
                "preset": entry["preset"],
                "sig": entry["sig"],
                "minExtSec": entry["extSec"],
                "extSec": entry["extSec"],
                "items": [entry],
            })

    for blk in blocks:
        temps = sorted({t for it in blk["items"] for t in it["fragment"]["annealingTemps"]})
        blk["temps"] = temps
        blk["runtime"] = compute_thermocycler_runtime(blk["preset"], blk["extSec"], temps)
    return blocks


def compute_diagnostic_digest(plan, module):
    """Compute batch Mastermix + per-candidate volumes for Miniprep diagnostic restriction screening."""
    cfg = module["config"]
    vol = float(cfg.get("reactionVol", 10))
    target_ng = float(cfg.get("targetInputNg", 300))
    enz_vol = float(cfg.get("enzymeVol", 0.3))
    enzymes = cfg.get("diagnosticEnzymes", [])
    excess = 1.0 + float(cfg.get("excessPct", 10)) / 100.0
    buf_vol = _r(vol / 10.0, 2)
    enz_total = _r(enz_vol * len(enzymes), 2)
    mm_per_tube = _r(buf_vol + enz_total, 2)

    mini_mod = next((m for m in plan["modules"] if m["type"] == "miniprep"), None)
    cand_map = (mini_mod["exec"].get("candidates", {}) if mini_mod else {})
    allowed_cts = set(cfg.get("constructIds") or [])
    rows = []
    for ct in plan["objects"]["constructs"]:
        if allowed_cts and ct["id"] not in allowed_cts:
            continue
        for cand in cand_map.get(ct["id"], []):
            conc = float(cand["conc"]) if cand.get("conc") else None
            dna_ul = _r(target_ng / conc, 2) if (conc and conc > 0) else None
            h2o = _r(max(0.0, vol - mm_per_tube - dna_ul), 2) if dna_ul is not None else None
            row_warns = []
            if dna_ul is not None and dna_ul < 0.2:
                row_warns.append("DNA volume below 0.2 µL pipette floor.")
            if dna_ul is not None and dna_ul + mm_per_tube > vol + 1e-9:
                row_warns.append("DNA + Mastermix exceeds reaction volume.")
            rows.append({
                "key": f"{ct['id']}:{cand['id']}",
                "construct": ct,
                "candidate": cand,
                "conc": conc,
                "dnaUl": dna_ul,
                "ddH2O": h2o,
                "warnings": row_warns,
            })

    count = len(rows)
    mult = _r(count * excess, 2) if count else 0.0
    mastermix = [
        {"key": "buffer", "name": cfg.get("buffer", "rCutSmart (10X)"), "perTube": buf_vol, "mix": _r(buf_vol * mult, 2)},
        *[{"key": f"enz_{i}", "name": ez, "perTube": enz_vol, "mix": _r(enz_vol * mult, 2)} for i, ez in enumerate(enzymes)],
    ]
    warnings = []
    if enz_total > vol * 0.1 + 1e-9:
        warnings.append("Total enzyme volume exceeds 10% of reaction volume (star activity risk).")
    return {
        "count": count,
        "multiplier": mult,
        "reactionVol": vol,
        "targetInputNg": target_ng,
        "masterMixPerTube": mm_per_tube,
        "masterMixTotal": _r(sum(r["mix"] for r in mastermix), 2),
        "mastermix": mastermix,
        "rows": rows,
        "warnings": warnings,
    }


def compute_digestions(plan):
    bbs = active_digest_backbones(plan)
    results = []
    for b in bbs:
        vol = float(b["reactionVol"])
        dna_ul = _r(b["targetInputNg"] / b["stockConc"], 2) if b["stockConc"] > 0 else None
        buf_ul = _r(vol / 10.0, 2)
        enz_ul = _r(b["enzymeVol"], 2)
        enz_total = enz_ul * len(b["enzymes"])
        h2o = _r(max(0.0, vol - (dna_ul or 0.0) - buf_ul - enz_total), 2) if dna_ul is not None else None
        users = [c["name"] for c in plan["objects"]["constructs"] if c.get("backboneId") == b["id"]]
        warnings = []
        if enz_total > vol * 0.1 + 1e-9:
            warnings.append("Total enzyme volume exceeds 10% of reaction volume (star activity risk).")
        if dna_ul is not None and dna_ul < 0.2:
            warnings.append("DNA volume is below 0.2 µL pipette floor.")
        results.append({
            "backbone": b,
            "dnaUl": dna_ul,
            "bufferUl": buf_ul,
            "enzymeUl": enz_ul,
            "ddH2O": h2o,
            "totalVol": vol,
            "constructs": users,
            "warnings": warnings,
        })
    return results


def _measured_concentrations(plan, upto_day=None):
    concs = {}
    for mod in plan["modules"]:
        if mod["type"] != "gel_extraction":
            continue
        for item_id, entry in mod["exec"].get("concentrations", {}).items():
            if not entry.get("conc"):
                continue
            cday = entry.get("day")
            if upto_day and cday and cday > upto_day:
                continue
            concs[item_id] = {"conc": float(entry["conc"]), "raw": entry["conc"], "day": cday, "source": "gel_extraction"}
    return concs


def compute_assemblies(plan, module, upto_day=None):
    cfg = module["config"]
    concs = _measured_concentrations(plan, upto_day)
    bb_map = {b["id"]: b for b in plan["objects"]["backbones"]}
    fr_map = {f["id"]: f for f in plan["objects"]["fragments"]}
    out = []
    for ct in plan["objects"]["constructs"]:
        bb = bb_map.get(ct.get("backboneId"))
        frags = [fr_map[fid] for fid in ct["fragmentIds"] if fid in fr_map]
        method = ct.get("assemblyMethod", "gibson")
        defaults = cfg["gibson"] if method == "gibson" else cfg["ligation"]
        ov_cfg = cfg.get("perConstruct", {}).get(ct["id"], {})
        total_vol = float(ov_cfg.get("totalVol", defaults["totalVol"]))
        vector_ng = float(ov_cfg.get("vectorNg", defaults["vectorNg"]))
        ratio = float(ov_cfg.get("molarRatio", defaults["molarRatio"]))
        pipette_min = float(defaults.get("pipetteMin", 0.2))
        fixed_vol = float(ov_cfg.get("masterMixVol", defaults["masterMixVol"])) if method == "gibson" else (
            float(defaults["bufferVol"]) + float(defaults["ligaseVol"])
        )
        available = total_vol - fixed_vol

        parts = []
        warnings = []
        missing = []
        if bb:
            if bb["sourceType"] == "ready":
                bb_conc = bb["stockConc"] if bb["stockConc"] > 0 else None
                bb_src = "ready stock"
            else:
                rec = concs.get(bb["id"])
                bb_conc = rec["conc"] if rec else None
                bb_src = rec["day"] or "gel extraction" if rec else "pending"
            bb_vol = _r(vector_ng / bb_conc, 2) if (bb_conc and bb_conc > 0) else None
            if bb_vol is None:
                missing.append(bb["name"])
            elif bb_vol < pipette_min:
                warnings.append(f"{bb['name']} volume ({bb_vol} µL) is below {pipette_min} µL pipette floor.")
            parts.append({
                "id": bb["id"],
                "role": "backbone",
                "name": bb["name"],
                "lengthBp": bb["lengthBp"],
                "conc": bb_conc,
                "concSource": bb_src,
                "reqMassNg": _r(vector_ng, 2),
                "volUl": bb_vol,
            })

        for f in frags:
            req_ng = _r(vector_ng * (f["lengthBp"] / bb["lengthBp"]) * ratio, 2) if bb else 0.0
            rec = concs.get(f["id"])
            f_conc = rec["conc"] if rec else None
            f_vol = _r(req_ng / f_conc, 2) if (f_conc and f_conc > 0) else None
            if f_vol is None:
                missing.append(f["name"])
            elif f_vol < pipette_min:
                warnings.append(f"{f['name']} volume ({f_vol} µL) is below {pipette_min} µL pipette floor.")
            parts.append({
                "id": f["id"],
                "role": "fragment",
                "name": f["name"],
                "lengthBp": f["lengthBp"],
                "conc": f_conc,
                "concSource": (rec["day"] or "gel extraction") if rec else "pending",
                "reqMassNg": req_ng,
                "volUl": f_vol,
            })

        known_dna_vol = sum(p["volUl"] for p in parts if p["volUl"] is not None)
        overflow = (not missing) and (known_dna_vol > available + 1e-9)
        if missing:
            h2o = None
            actual_total = None
            scaled_vector_ng = None
        elif overflow:
            h2o = 0.0
            actual_total = _r(fixed_vol + known_dna_vol, 2)
            scaled_vector_ng = _r(vector_ng * available / known_dna_vol, 1)
            warnings.append(f"DNA volume ({_r(known_dna_vol, 2)} µL) exceeds available {available} µL; ddH2O set to 0 µL (total {actual_total} µL).")
        else:
            h2o = _r(available - known_dna_vol, 2)
            actual_total = _r(total_vol, 2)
            scaled_vector_ng = None

        pieces = len(parts)
        incubation = ("50°C for 15 min" if pieces <= 3 else "50°C for 60 min (up to 4 h, do not incubate overnight)") if method == "gibson" else "Room temperature for 10 min (or 16°C overnight)"
        out.append({
            "construct": ct,
            "method": method,
            "totalVol": total_vol,
            "fixedVol": fixed_vol,
            "vectorNg": vector_ng,
            "molarRatio": ratio,
            "parts": parts,
            "ddH2O": h2o,
            "actualTotalVol": actual_total,
            "overflow": overflow,
            "scaledVectorNg": scaled_vector_ng,
            "missing": missing,
            "warnings": warnings,
            "incubation": incubation,
        })
    return out


# --- English Daily Note generation for modular plans (plugged into planner_review.py) ---

def _fmt_sec(sec):
    m, s = divmod(int(sec), 60)
    return f"{m}:{s:02d}"


def collect_day_sources(plans, day):
    """Return modular plan items touching `day` for daily note & archive provenance."""
    sources = []
    for plan in plans:
        if plan.get("kind") != "modular" or plan.get("status") != "active":
            continue
        touched = []
        for mod in plan["modules"]:
            ex = mod["exec"]
            done_days = set(ex.get("done", {}).values())
            conc_days = {v.get("day") for v in ex.get("concentrations", {}).values() if v.get("day")}
            cand_days = {r.get("day") for rows in ex.get("candidates", {}).values() for r in rows if r.get("day")}
            if day in ({mod.get("day"), mod.get("originalDay")} | done_days | conc_days | cand_days):
                touched.append(mod)
        if touched:
            # Exclude originalSnapshot from daily source digest so snapshot metadata stays compact.
            slim = {k: v for k, v in plan.items() if k != "originalSnapshot"}
            sources.append({
                "kind": "modular",
                "plan": plan["id"],
                "project": plan["title"],
                "revision": plan["revision"],
                "planBody": slim,
                "modules": touched,
            })
    return sources


def append_english_note(record, plans, day):
    """Append structured English plan/data/completed/pending lines from modular plans."""
    for plan in plans:
        if plan.get("kind") != "modular" or plan.get("status") != "active":
            continue
        ct_map = {c["id"]: c for c in plan["objects"]["constructs"]}
        bb_map = {b["id"]: b for b in plan["objects"]["backbones"]}
        fr_map = {f["id"]: f for f in plan["objects"]["fragments"]}
        for mod in plan["modules"]:
            ex = mod["exec"]
            done_map = ex.get("done", {})
            prefix = f"{plan['title']} / {mod['title']}"
            scheduled_today = day in (mod.get("day"), mod.get("originalDay"))
            moved = mod.get("originalDay") != mod.get("day")
            move_note = f" (originally {mod.get('originalDay') or 'undated'}, now {mod.get('day') or 'undated'})" if moved else ""

            if scheduled_today:
                extra = f" · {mod['notes']}" if mod.get("notes") else ""
                if mod["type"] == "pcr_setup":
                    groups = compute_pcr_groups(plan, mod)
                    summary = "; ".join(f"{g['label']} ({g['tubes']} tubes, {g['multiplier']}x = {g['mixTotal']} uL)" for g in groups)
                    record["plan"].append(f"{prefix} — {mod['config']['polymerase']}, {summary}{move_note}{extra}")
                elif mod["type"] == "thermocycler":
                    blocks = compute_thermocycler_blocks(plan, mod)
                    summary = "; ".join(
                        f"{b['id']}: {', '.join(it['fragment']['name'] for it in b['items'])} "
                        f"({b['preset']['name']}, {b['preset']['stage1Cycles']}"
                        f"{'+' + str(b['preset']['stage2Cycles']) if b['preset']['stage2Cycles'] else ''} cycles, "
                        f"Ta {'/'.join(str(t) for t in b['temps'])}°C, ext {_fmt_sec(b['extSec'])}, "
                        f"est ~{round(b['runtime']['estTotalSec'] / 60)} min)"
                        for b in blocks
                    )
                    record["plan"].append(f"{prefix} — {summary}{move_note}{extra}")
                elif mod["type"] == "digestion":
                    if mod["config"].get("purpose") == "diagnostic":
                        diag = compute_diagnostic_digest(plan, mod)
                        enz_str = " + ".join(mod["config"].get("diagnosticEnzymes", [])) or "unspecified enzymes"
                        record["plan"].append(
                            f"{prefix} — Diagnostic digest ({enz_str}, {diag['count']} candidates, "
                            f"{diag['targetInputNg']:g} ng in {diag['reactionVol']:g} uL, "
                            f"{mod['config'].get('incubateTemp', '37°C')} {mod['config'].get('incubateTime', '30 min')}){move_note}{extra}"
                        )
                    else:
                        digs = compute_digestions(plan)
                        summary = "; ".join(
                            f"{d['backbone']['name']} ({' + '.join(d['backbone']['enzymes']) or 'no enzymes'}, "
                            f"{d['backbone']['targetInputNg']:g} ng in {d['totalVol']:g} uL, {d['backbone']['incubateTemp']} {d['backbone']['incubateTime']})"
                            for d in digs
                        )
                        record["plan"].append(f"{prefix} — {summary or 'Backbone digestion'}{move_note}{extra}")
                elif mod["type"] == "gel_extraction":
                    if mod["config"].get("purpose") == "diagnostic":
                        record["plan"].append(f"{prefix} — Diagnostic screening gel ({mod['config']['gelPct']:g}% agarose, {mod['config']['ladder']}) for Miniprep candidates{move_note}{extra}")
                    else:
                        record["plan"].append(f"{prefix} — {mod['config']['gelPct']:g}% agarose gel ({mod['config']['ladder']}) and band extraction{move_note}{extra}")
                elif mod["type"] == "assembly":
                    asms = compute_assemblies(plan, mod, day)
                    summary = "; ".join(
                        f"{a['construct']['name']} ({a['method'].title()}, {a['vectorNg']:g} ng vector, 1:{a['molarRatio']:g}, {a['incubation']})"
                        for a in asms
                    )
                    record["plan"].append(f"{prefix} — {summary}{move_note}{extra}")
                else:
                    names = ", ".join(c["name"] for c in plan["objects"]["constructs"])
                    record["plan"].append(f"{prefix} — {names}{move_note}{extra}")

            # Recorded values, concentrations, and actual volume overrides
            if mod["type"] == "gel_extraction":
                photo = ex.get("gelPhoto")
                if photo and (scheduled_today or day in done_map.values() or any(
                    e.get("day") == day for e in ex.get("concentrations", {}).values()
                )):
                    rot = photo.get("rotate90", 0)
                    fine = photo.get("fineAngle", 0.0)
                    crop = photo.get("crop", {})
                    t_cnt = len(photo.get("rulerTicks", []))
                    m_cnt = len(photo.get("marks", []))
                    tf_parts = []
                    if rot:
                        tf_parts.append(f"rotate {rot}°")
                    if abs(fine) >= 0.05:
                        tf_parts.append(f"level {fine:+.1f}°")
                    if photo.get("invert"):
                        tf_parts.append("inverted display")
                    tf_parts.append(
                        f"crop L{round(crop.get('left', 0)*100)}%-R{round(crop.get('right', 1)*100)}%/"
                        f"T{round(crop.get('top', 0)*100)}%-B{round(crop.get('bottom', 1)*100)}%"
                    )
                    annot_parts = []
                    if t_cnt:
                        annot_parts.append(f"{t_cnt} manual ladder ticks")
                    if m_cnt:
                        annot_parts.append(f"{m_cnt} manual band marks")
                    extra_annot = f"; {', '.join(annot_parts)}" if annot_parts else ""
                    record["data"].append(
                        f"{prefix} · Gel photo: {photo['originalName']} "
                        f"(original preserved as {photo['attachment']}; display: {', '.join(tf_parts)}{extra_annot})."
                    )
                if mod["config"].get("purpose") == "diagnostic":
                    mini_mod = next((m for m in plan["modules"] if m["type"] == "miniprep"), None)
                    cand_map = mini_mod["exec"].get("candidates", {}) if mini_mod else {}
                    for cid, rows in cand_map.items():
                        cname = ct_map.get(cid, {"name": cid})["name"]
                        for row in rows:
                            okey = f"{cid}:{row['id']}"
                            obs = ex.get("observations", {}).get(okey, "")
                            if (obs or row.get("screenOk") or row.get("sentSeq")) and (scheduled_today or day in done_map.values()):
                                tags = []
                                if row.get("screenOk"):
                                    tags.append("screen expected")
                                if row.get("sentSeq"):
                                    tags.append("selected for sequencing")
                                tstr = f" ({', '.join(tags)})" if tags else ""
                                otext = f" {obs}" if obs else ""
                                record["data"].append(f"{prefix} · {cname} / {row['label'] or row['id']} —{otext}{tstr}.")
                else:
                    for item_id, entry in ex.get("concentrations", {}).items():
                        if entry.get("day") == day and entry.get("conc"):
                            label = (bb_map.get(item_id) or fr_map.get(item_id) or {"name": item_id})["name"]
                            ratios = []
                            if entry.get("a260_280"):
                                ratios.append(f"A260/A280 {entry['a260_280']}")
                            if entry.get("a260_230"):
                                ratios.append(f"A260/A230 {entry['a260_230']}")
                            cut = f", cut from {entry['cutFrom']}" if entry.get("cutFrom") else ""
                            rtext = f" ({', '.join(ratios)})" if ratios else ""
                            record["data"].append(f"{prefix} · {label} — {entry['conc']} ng/µL{rtext}{cut}.")
            elif mod["type"] == "assembly":
                asms = compute_assemblies(plan, mod, day)
                for a in asms:
                    cid = a["construct"]["id"]
                    if done_map.get(cid) == day or mod.get("day") == day:
                        if not a["missing"]:
                            vols = []
                            for p in a["parts"]:
                                ov_key = f"{cid}:{p['id']}"
                                actual = ex.get("overrides", {}).get(ov_key)
                                if actual:
                                    vols.append(f"{p['name']} {actual} uL (calc {p['volUl']} uL)")
                                else:
                                    vols.append(f"{p['name']} {p['volUl']} uL")
                            mix_label = "Gibson Master Mix" if a["method"] == "gibson" else "Ligase + Buffer"
                            vols.append(f"{mix_label} {a['fixedVol']:g} uL")
                            vols.append(f"ddH2O {a['ddH2O']:g} uL")
                            record["data"].append(f"{prefix} · {a['construct']['name']} — Pipetted: {', '.join(vols)} (total {a['actualTotalVol']:g} uL).")
            elif mod["type"] == "miniprep":
                for cid, rows in ex.get("candidates", {}).items():
                    cname = ct_map.get(cid, {"name": cid})["name"]
                    for row in rows:
                        if row.get("day") == day and row.get("conc"):
                            record["data"].append(f"{prefix} · {cname} / {row['label'] or row['id']} — Miniprep concentration {row['conc']} ng/µL.")
            elif mod["type"] == "midiprep":
                for cid, entry in ex.get("concentrations", {}).items():
                    if entry.get("day") == day and entry.get("conc"):
                        cname = ct_map.get(cid, {"name": cid})["name"]
                        record["data"].append(f"{prefix} · {cname} — Final Midiprep concentration {entry['conc']} ng/µL.")

            # Manual volume overrides on PCR / Digestion
            if mod["type"] in ("pcr_setup", "digestion") and (scheduled_today or day in done_map.values()):
                for ov_key, val in ex.get("overrides", {}).items():
                    record["data"].append(f"{prefix} · Volume override [{ov_key}] — actual {val} uL.")

            # Completed & pending items
            for target_id, dday in done_map.items():
                if dday == day:
                    label = (ct_map.get(target_id) or bb_map.get(target_id) or fr_map.get(target_id) or {"name": target_id})["name"]
                    record["completed"].append(f"{prefix} · {label} — Confirmed on {day}.")

            if mod.get("day") == day:
                expected_ids = _expected_item_ids(plan, mod)
                for tid, tlabel in expected_ids:
                    dday = done_map.get(tid)
                    if not dday or dday > day:
                        record["pending"].append(f"{prefix} · {tlabel} — Completion unconfirmed.")

        # Sequencing confirmed / Benchling registration notes if confirmed construct has benchling/candidate
        for c in plan["objects"]["constructs"]:
            seq_mod = next((m for m in plan["modules"] if m["type"] == "sequencing"), None)
            if seq_mod and seq_mod["exec"].get("done", {}).get(c["id"]) == day and c["confirmedCandidate"]:
                line = f"Sequencing confirmed that {c['confirmedCandidate']} matched the intended {c['name']} sequence."
                if c["benchlingId"]:
                    line += f" Registered in Benchling as {c['benchlingId']}."
                record["completed"].append(line)


def _expected_item_ids(plan, mod):
    t = mod["type"]
    if t == "pcr_setup":
        return [(g["id"], g["label"]) for g in compute_pcr_groups(plan, mod)]
    if t == "thermocycler":
        return [(b["id"], f"{b['id']} ({', '.join(it['fragment']['name'] for it in b['items'])})") for b in compute_thermocycler_blocks(plan, mod)]
    if t == "digestion":
        if mod["config"].get("purpose") == "diagnostic":
            diag = compute_diagnostic_digest(plan, mod)
            return [(r["key"], f"{r['construct']['name']} / {r['candidate']['label'] or r['candidate']['id']}") for r in diag["rows"]]
        return [(d["backbone"]["id"], d["backbone"]["name"]) for d in compute_digestions(plan)]
    if t == "gel_extraction":
        if mod["config"].get("purpose") == "diagnostic":
            return [(c["id"], c["name"]) for c in plan["objects"]["constructs"]]
        items = [(b["id"], b["name"]) for b in active_digest_backbones(plan)]
        items += [(f["id"], f["name"]) for f in active_pcr_targets(plan)]
        return items
    if t in ("assembly", "transformation", "miniprep", "sequencing"):
        return [(c["id"], c["name"]) for c in plan["objects"]["constructs"]]
    if t == "midiprep":
        return [(c["id"], c["name"]) for c in plan["objects"]["constructs"] if c.get("needsMidiprep")]
    return []
