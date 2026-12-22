"""Tests for the modular executable experiment workbench backend, calculations, and archiving."""
import json
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import planner
import planner_demo
import planner_workbench


def sample_plan(day="2026-12-22"):
    return {
        "id": "W-DEMO-1",
        "kind": "modular",
        "title": "CL-20 Chimera Panel",
        "objects": {
            "backbones": [{
                "id": "BB1",
                "name": "pVEC-801",
                "sourceType": "digest",
                "lengthBp": 9976,
                "totalPlasmidBp": 11400,
                "stockConc": 2500,
                "targetInputNg": 2500,
                "enzymes": ["EcoRI-HF", "AgeI-HF"],
                "buffer": "rCutSmart (10X)",
                "reactionVol": 50,
                "enzymeVol": 1.0,
                "incubateTemp": "37°C",
                "incubateTime": "1 h",
            }],
            "fragments": [
                {
                    "id": "F1", "name": "Frag_Long", "lengthBp": 1902,
                    "templateName": "pT-101", "templateConc": 500, "templateInputNg": 500,
                    "primerF": "O101", "primerR": "O102", "annealingTemps": [52, 56], "highGC": False,
                },
                {
                    "id": "F2", "name": "Frag_Mid", "lengthBp": 373,
                    "templateName": "pT-101", "templateConc": 500, "templateInputNg": 500,
                    "primerF": "O103", "primerR": "O104", "annealingTemps": [52, 56], "highGC": False,
                },
                {
                    "id": "F3", "name": "Frag_Short", "lengthBp": 179,
                    "templateName": "pT-102", "templateConc": 500, "templateInputNg": 500,
                    "primerF": "O105", "primerR": "O106", "annealingTemps": [54, 58], "highGC": False,
                },
            ],
            "constructs": [
                {
                    "id": "CT1", "name": "Alpha-Chimera", "designId": "DS1", "designLabel": "v1",
                    "designFile": "Panel/Alpha/Alpha.dna", "backboneId": "BB1",
                    "fragmentIds": ["F1", "F2", "F3"], "assemblyMethod": "gibson",
                    "antibiotic": "Ampicillin", "needsMidiprep": True,
                    "seqStatus": "not_sent", "confirmedCandidate": "", "benchlingId": "",
                    "sufficientForUse": False,
                },
                {
                    "id": "CT2", "name": "Beta-Trunc", "designId": "DS2", "designLabel": "v1",
                    "designFile": "Panel/Beta/Beta.dna", "backboneId": "BB1",
                    "fragmentIds": ["F1"], "assemblyMethod": "ligation",
                    "antibiotic": "Ampicillin", "needsMidiprep": False,
                    "seqStatus": "not_sent", "confirmedCandidate": "", "benchlingId": "",
                    "sufficientForUse": False,
                },
            ],
        },
        "modules": [
            {"id": "M1", "type": "pcr_setup", "title": "Batch PCR setup", "day": day, "notes": "",
             "config": {"mixMode": "by_template", "reactionVol": 50, "excessPct": 5}, "exec": {}},
            {"id": "M2", "type": "thermocycler", "title": "Thermocycler runs", "day": day, "notes": "",
             "config": {"defaultPreset": "gibson_2stage", "extRateSecPerKb": 30, "groupThresholdSec": 25}, "exec": {}},
            {"id": "M3", "type": "digestion", "title": "Backbone digestion", "day": day, "notes": "",
             "config": {"purpose": "backbone"}, "exec": {}},
            {"id": "M4", "type": "gel_extraction", "title": "Gel & extraction", "day": day, "notes": "",
             "config": {"ladder": "1kb_plus", "gelPct": 1.0}, "exec": {}},
            {"id": "M5", "type": "assembly", "title": "DNA assembly", "day": day, "notes": "",
             "config": {"gibson": {"totalVol": 10, "masterMixVol": 3, "vectorNg": 50, "molarRatio": 3, "pipetteMin": 0.2}},
             "exec": {}},
            {"id": "M6", "type": "sequencing", "title": "Sequencing review", "day": None, "notes": "",
             "config": {}, "exec": {}},
        ],
    }


class PlannerWorkbenchTest(unittest.TestCase):
    def test_biochemical_calculations_and_edge_cases(self):
        plan = planner_workbench.validate_plan(sample_plan(), publish=True)

        # 1. PCR shared-template grouping deduplicates F1 across CT1 & CT2 and pools F1+F2 on pT-101
        pcr_groups = planner_workbench.compute_pcr_groups(plan, plan["modules"][0])
        self.assertEqual(len(pcr_groups), 2)
        self.assertEqual(pcr_groups[0]["tubes"], 4)  # F1 (2) + F2 (2) sharing pT-101
        self.assertEqual(pcr_groups[1]["tubes"], 2)  # F3 (2) on pT-102
        self.assertEqual(pcr_groups[0]["multiplier"], 4.2)  # 4 * 1.05
        # Verify real bench pipetting order: ddH2O first, Q5 Polymerase last
        self.assertEqual(pcr_groups[0]["reagents"][0]["key"], "ddH2O")
        self.assertEqual(pcr_groups[0]["reagents"][-1]["key"], "polymerase")

        # 1b. PCR-linearized backbone flows into PCR setup + thermocycler automatically
        plan_pcr_bb = sample_plan()
        plan_pcr_bb["objects"]["backbones"][0]["sourceType"] = "pcr"
        plan_pcr_bb["objects"]["backbones"][0]["primerF"] = "O901"
        plan_pcr_bb["objects"]["backbones"][0]["primerR"] = "O902"
        plan_pcr_bb["objects"]["backbones"][0]["annealingTemps"] = [60]
        v_pcr_bb = planner_workbench.validate_plan(plan_pcr_bb, publish=False)
        self.assertEqual(len(planner_workbench.compute_digestions(v_pcr_bb)), 0)
        targets = planner_workbench.active_pcr_targets(v_pcr_bb)
        self.assertTrue(any(t["id"] == "BB1" and t["role"] == "backbone_pcr" for t in targets))

        # 2. Thermocycler splits long fragment (1902 bp -> 60s) from short fragments (373/179 bp -> 15s/10s)
        tc_blocks = planner_workbench.compute_thermocycler_blocks(plan, plan["modules"][1])
        self.assertEqual(len(tc_blocks), 2)
        short_blk, long_blk = sorted(tc_blocks, key=lambda b: b["extSec"])
        self.assertEqual([it["fragment"]["id"] for it in short_blk["items"]], ["F3", "F2"])
        self.assertEqual(short_blk["temps"], [52, 54, 56, 58])
        self.assertEqual([it["fragment"]["id"] for it in long_blk["items"]], ["F1"])
        # Verify exact hold time & ramp estimate on long block (120 + 5*(20+30+60) + 20*(20+60) + 600 = 2870s)
        self.assertEqual(long_blk["runtime"]["holdSec"], 2870)
        self.assertGreater(long_blk["runtime"]["rampSec"], 400)
        self.assertEqual(long_blk["runtime"]["estTotalSec"], long_blk["runtime"]["holdSec"] + long_blk["runtime"]["rampSec"])

        # Custom step edits (e.g., switching F1 to 1-stage 30-cycle PCR with 90s ext) persist cleanly
        plan_custom = sample_plan()
        plan_custom["modules"][1]["config"]["fragmentOverrides"] = {
            "F1": {"stage1Cycles": 30, "stage2Cycles": 0, "extSec": 90, "initSec": 30, "finalExtSec": 120}
        }
        validated_custom = planner_workbench.validate_plan(plan_custom, publish=False)
        custom_blocks = planner_workbench.compute_thermocycler_blocks(validated_custom, validated_custom["modules"][1])
        f1_blk = next(b for b in custom_blocks if any(it["fragment"]["id"] == "F1" for it in b["items"]))
        self.assertEqual(f1_blk["preset"]["stage1Cycles"], 30)
        self.assertEqual(f1_blk["preset"]["stage2Cycles"], 0)
        self.assertEqual(f1_blk["extSec"], 90)
        self.assertEqual(f1_blk["runtime"]["holdSec"], 30 + 30 * (20 + 30 + 90) + 120)

        # 3. Shared backbone digestion: 2500ng / 2500ng/uL = 1 uL, 2 enzymes = 2 uL, 10x buffer = 5 uL, ddH2O = 42 uL
        digs = planner_workbench.compute_digestions(plan)
        self.assertEqual(len(digs), 1)
        self.assertEqual(digs[0]["dnaUl"], 1.0)
        self.assertEqual(digs[0]["bufferUl"], 5.0)
        self.assertEqual(digs[0]["ddH2O"], 42.0)
        self.assertEqual(digs[0]["constructs"], ["Alpha-Chimera", "Beta-Trunc"])

        # 4. Gibson assembly before NanoDrop shows pending concentrations cleanly
        asms_before = planner_workbench.compute_assemblies(plan, plan["modules"][4])
        self.assertEqual(len(asms_before[0]["missing"]), 4)
        self.assertIsNone(asms_before[0]["ddH2O"])

        # 5. Enter exact NanoDrop concentrations -> exact molar-ratio masses & volumes
        plan["modules"][3]["exec"]["concentrations"] = {
            "BB1": {"conc": "81.76", "a260_280": "", "a260_230": "", "cutFrom": "Digest", "day": "2026-12-22"},
            "F1": {"conc": "20.39", "a260_280": "", "a260_230": "", "cutFrom": "56°C", "day": "2026-12-22"},
            "F2": {"conc": "12.16", "a260_280": "", "a260_230": "", "cutFrom": "56°C", "day": "2026-12-22"},
            "F3": {"conc": "6.37", "a260_280": "", "a260_230": "", "cutFrom": "54°C", "day": "2026-12-22"},
        }
        asms = planner_workbench.compute_assemblies(plan, plan["modules"][4])
        alpha = asms[0]
        masses = {p["id"]: p["reqMassNg"] for p in alpha["parts"]}
        vols = {p["id"]: p["volUl"] for p in alpha["parts"]}
        self.assertEqual(masses, {"BB1": 50.0, "F1": 28.6, "F2": 5.61, "F3": 2.69})
        self.assertEqual(vols, {"BB1": 0.61, "F1": 1.4, "F2": 0.46, "F3": 0.42})
        self.assertEqual(alpha["ddH2O"], 4.11)
        self.assertEqual(alpha["actualTotalVol"], 10.0)

        # 6. Overflow case (very dilute DNA -> ddH2O = 0 and scaledVectorNg suggested) + <0.2 uL pipette floor warning
        plan["modules"][3]["exec"]["concentrations"]["F1"]["conc"] = "4.0"  # 28.6/4 = 7.15 uL > 7.0 uL available
        plan["modules"][3]["exec"]["concentrations"]["F3"]["conc"] = "30.0"  # 2.69/30 = 0.09 uL < 0.2 uL
        asms_ov = planner_workbench.compute_assemblies(plan, plan["modules"][4])
        self.assertTrue(asms_ov[0]["overflow"])
        self.assertEqual(asms_ov[0]["ddH2O"], 0.0)
        self.assertGreater(asms_ov[0]["actualTotalVol"], 10.0)
        self.assertIsNotNone(asms_ov[0]["scaledVectorNg"])
        self.assertTrue(any("0.2" in w for w in asms_ov[0]["warnings"]))

        # 7. Diagnostic digest + screening gel inserted after Miniprep
        plan_diag = sample_plan("2026-12-24")
        plan_diag["modules"].extend([
            {
                "id": "M_MINI", "type": "miniprep", "title": "Miniprep", "day": "2026-12-24", "notes": "",
                "config": {"defaultColonies": 2},
                "exec": {"candidates": {"CT1": [
                    {"id": "C1", "label": "A-1", "conc": "150", "screenOk": True, "sentSeq": True, "day": "2026-12-24"},
                    {"id": "C2", "label": "A-2", "conc": "300", "screenOk": False, "sentSeq": False, "day": "2026-12-24"},
                ]}},
            },
            {
                "id": "M_DIAG", "type": "digestion", "title": "Diagnostic digest", "day": "2026-12-24", "notes": "",
                "config": {
                    "purpose": "diagnostic", "diagnosticEnzymes": ["EcoRI-HF", "BamHI-HF"],
                    "reactionVol": 10, "targetInputNg": 300, "enzymeVol": 0.3, "excessPct": 10,
                    "expectedBands": {"CT1": [6200, 2800, 1400]},
                },
                "exec": {},
            },
            {
                "id": "M_DGEL", "type": "gel_extraction", "title": "Diagnostic screening gel", "day": "2026-12-24", "notes": "",
                "config": {"purpose": "diagnostic", "ladder": "1kb_plus", "gelPct": 1.0},
                "exec": {"observations": {"CT1:C1": "Expected 3-band pattern"}},
            },
        ])
        vdiag = planner_workbench.validate_plan(plan_diag, publish=True)
        diag_calc = planner_workbench.compute_diagnostic_digest(vdiag, vdiag["modules"][-2])
        self.assertEqual(diag_calc["count"], 2)
        self.assertEqual(diag_calc["masterMixPerTube"], 1.6)  # 1.0 buffer + 0.3 + 0.3 enzymes
        self.assertEqual(diag_calc["rows"][0]["dnaUl"], 2.0)  # 300 / 150
        self.assertEqual(diag_calc["rows"][0]["ddH2O"], 6.4)  # 10 - 1.6 - 2.0
        self.assertEqual(diag_calc["rows"][1]["dnaUl"], 1.0)  # 300 / 300
        note = {"plan": [], "data": [], "completed": [], "pending": []}
        planner_workbench.append_english_note(note, [vdiag], "2026-12-24")
        self.assertTrue(any("Diagnostic digest (EcoRI-HF + BamHI-HF" in x for x in note["plan"]))
        self.assertTrue(any("Expected 3-band pattern (screen expected, selected for sequencing)" in x for x in note["data"]))

    def test_persistence_bench_update_preview_invalidation_and_archive(self):
        with tempfile.TemporaryDirectory() as folder:
            root = planner_demo.prepare(Path(folder) / "demo")
            with closing(planner_demo.open_demo(root)) as db:
                # Save draft -> publish
                raw = sample_plan("2026-12-22")
                st = planner.handle(root, db, {"action": "save", "op": "op1", "rev": 0, "plan": raw})
                saved = st["plans"][0]
                self.assertEqual(saved["status"], "draft")
                self.assertEqual(saved["revision"], 1)

                st = planner.handle(root, db, {"action": "publish", "op": "op2", "rev": 1, "plan": saved})
                active = st["plans"][0]
                self.assertEqual(active["status"], "active")
                self.assertIn("originalSnapshot", active)
                self.assertEqual(active["modules"][0]["originalDay"], "2026-12-22")

                # Bench execution update: fill NanoDrop, add actual override, confirm Alpha assembly, move digestion day
                active["modules"][3]["exec"]["concentrations"] = {
                    "BB1": {"conc": "81.76", "a260_280": "", "a260_230": "", "cutFrom": "Digest", "day": "2026-12-22"},
                    "F1": {"conc": "20.39", "a260_280": "", "a260_230": "", "cutFrom": "56°C", "day": "2026-12-22"},
                    "F2": {"conc": "12.16", "a260_280": "", "a260_230": "", "cutFrom": "56°C", "day": "2026-12-22"},
                    "F3": {"conc": "6.37", "a260_280": "", "a260_230": "", "cutFrom": "54°C", "day": "2026-12-22"},
                }
                active["modules"][4]["exec"]["overrides"] = {"CT1:F3": "0.5"}
                active["modules"][4]["exec"]["done"] = {"CT1": "2026-12-22"}
                active["modules"][2]["day"] = "2026-12-23"

                st = planner.handle(root, db, {"action": "workbench_update", "op": "op3", "rev": 2, "plan": active})
                updated = st["plans"][0]
                self.assertEqual(updated["modules"][2]["originalDay"], "2026-12-22")
                self.assertEqual(updated["modules"][2]["day"], "2026-12-23")

                # Stage daily English note
                staged = planner.handle(root, db, {"action": "stage", "day": "2026-12-22"})
                note = staged["note"]
                self.assertTrue(any("Frag_Short 0.5 uL (calc 0.42 uL)" in line for line in note["data"]))
                self.assertTrue(any("Alpha-Chimera — Confirmed on 2026-12-22." in line for line in note["completed"]))
                self.assertTrue(any("Beta-Trunc — Completion unconfirmed." in line for line in note["pending"]))

                # Mutating bench data invalidates the staged preview
                updated["modules"][4]["exec"]["done"]["CT2"] = "2026-12-22"
                planner.handle(root, db, {"action": "workbench_update", "op": "op4", "rev": 3, "plan": updated})
                with self.assertRaises(ValueError):
                    planner.handle(root, db, {
                        "action": "approve", "draft": staged["draft"], "confirmation": staged["confirmation"],
                    })

                # Re-stage and approve cleanly
                staged2 = planner.handle(root, db, {"action": "stage", "day": "2026-12-22"})
                st_final = planner.handle(root, db, {
                    "action": "approve", "draft": staged2["draft"], "confirmation": staged2["confirmation"],
                })
                self.assertEqual(len(st_final["archives"]), 1)
                self.assertTrue(any("Beta-Trunc — Confirmed on 2026-12-22." in line for line in st_final["archives"][0]["record"]["completed"]))

    def test_http_server_serves_modular_assets_and_saves_workbench_plan(self):
        import threading
        import urllib.request
        with tempfile.TemporaryDirectory() as folder:
            with planner_demo.serve(Path(folder) / "http-demo", 0) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = f"http://127.0.0.1:{server.server_port}"
                try:
                    for asset in ("/wb_tiff.js", "/workbench_engine.js", "/workbench_gel.js",
                                  "/workbench_photo.js", "/workbench_sample.js", "/workbench_view.js",
                                  "/app.js", "/views.js", "/style.css"):
                        with urllib.request.urlopen(base + asset) as resp:
                            self.assertEqual(resp.status, 200)
                            self.assertGreater(len(resp.read()), 100)
                finally:
                    server.shutdown()
                    thread.join()

    def test_gel_photo_metadata_empty_lanes_and_english_provenance(self):
        plan = sample_plan("2026-12-22")
        gel_mod = plan["modules"][3]
        gel_mod["config"]["emptyAfter"] = ["ladder", "pcr:F2:56"]
        fake_sha = "a" * 64 + ".png"
        gel_mod["exec"]["gelPhoto"] = {
            "attachment": fake_sha,
            "originalName": "2026-12-22_PCR_Gel_Raw.png",
            "mime": "image/png",
            "bytes": 4200,
            "rotate90": 90,
            "fineAngle": -1.5,
            "invert": True,
            "calibrated": True,
            "crop": {"left": 0.08, "top": 0.1, "right": 0.92, "bottom": 0.88},
            "rulerTicks": [{"id": "tk_1", "label": "3k", "y": 0.35}, {"id": "tk_2", "label": "1k", "y": 0.65}],
            "marks": [
                {"id": "mk_1", "kind": "arrow", "x": 0.32, "y": 0.42, "label": "Target 2.8 kb", "color": "#34d399"},
                {"id": "mk_2", "kind": "cutbox", "x": 0.32, "y": 0.42, "w": 0.1, "h": 0.07, "label": "Cut", "color": "#38bdf8"},
            ],
        }
        clean = planner_workbench.validate_plan(plan, publish=True)
        c_gel = clean["modules"][3]
        self.assertEqual(c_gel["config"]["emptyAfter"], ["ladder", "pcr:F2:56"])
        self.assertEqual(c_gel["exec"]["gelPhoto"]["rotate90"], 90)
        self.assertEqual(c_gel["exec"]["gelPhoto"]["fineAngle"], -1.5)
        self.assertEqual(len(c_gel["exec"]["gelPhoto"]["rulerTicks"]), 2)
        self.assertEqual(len(c_gel["exec"]["gelPhoto"]["marks"]), 2)

        record = {"plan": [], "data": [], "completed": [], "pending": []}
        planner_workbench.append_english_note(record, [clean], "2026-12-22")
        self.assertTrue(any(
            "2026-12-22_PCR_Gel_Raw.png" in line and fake_sha in line and "rotate 90°" in line and "2 manual ladder ticks" in line
            for line in record["data"]
        ))

        # Invalid attachment reference must be rejected
        bad = sample_plan("2026-12-22")
        bad["modules"][3]["exec"]["gelPhoto"] = {"attachment": "../escape.png", "originalName": "x.png"}
        with self.assertRaises(ValueError):
            planner_workbench.validate_plan(bad, publish=False)


if __name__ == "__main__":
    unittest.main()
