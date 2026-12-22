"""Tests for SnapGene .dna parser, Private Vault Workbench server, and AI Skill planner_cli."""
import io
import json
import struct
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zlib
from contextlib import closing, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import planner
import planner_cli
import planner_demo
import planner_private
import snapgene_parser
import vault
from test_planner_workbench import sample_plan


def _pkt(ptype: int, payload: bytes) -> bytes:
    return bytes([ptype]) + struct.pack(">I", len(payload)) + payload


def _build_synthetic_dna(path: Path, *, compress_history=True, bad_dtd=False):
    # 1000 bp sequence with 65% GC (650 G/C, 350 A/T)
    seq = ("G" * 325 + "C" * 325 + "A" * 175 + "T" * 175).encode("ascii")
    cookie = b"SnapGene" + struct.pack(">HHH", 1, 14, 15)
    dna_pkt = bytes([0x03]) + seq  # circular + double-stranded

    features_xml = b"""<Features>
      <Feature name="Insert_Alpha" type="CDS"><Segment range="101-600"/></Feature>
      <Feature name="AmpR" type="CDS"><Segment range="701-950"/></Feature>
    </Features>"""
    if bad_dtd:
        features_xml = b'<!DOCTYPE foo [<!ENTITY xxe "bad">]>' + features_xml

    primers_xml = b"""<Primers>
      <Primer name="O101" sequence="ATGCGTACGTACGTACGTAC">
        <BindingSite location="101-120" boundStrand="0" meltingTemperature="56.4"/>
      </Primer>
      <Primer name="O102" sequence="TGCATGCATGCATGCATGCA">
        <BindingSite location="581-600" boundStrand="1" meltingTemperature="58.1"/>
      </Primer>
    </Primers>"""

    history_xml = b"""<HistoryTree>
      <Node name="Chimera_Test" operation="gibsonAssembly" seqLen="1000">
        <Node name="pVEC-801_cut" operation="digest" seqLen="500">
          <Enzyme name="EcoRI-HF"/><Enzyme name="AgeI-HF"/>
          <Node name="pVEC-801" operation="makeDna" seqLen="700"/>
        </Node>
        <Node name="Frag_One" operation="amplifyFragment" seqLen="500">
          <Primers><Primer name="O101"/><Primer name="O102"/></Primers>
          <Node name="pTMP-101" operation="makeDna" seqLen="4000"/>
        </Node>
      </Node>
    </HistoryTree>"""
    hist_payload = zlib.compress(history_xml) if compress_history else history_xml

    notes_xml = b"<Notes><CustomMapLabel>Chimera_Test</CustomMapLabel><Description>Fictional construct.</Description></Notes>"

    data = b"".join([
        _pkt(0x09, cookie),
        _pkt(0x00, dna_pkt),
        _pkt(0x0A, features_xml),
        _pkt(0x05, primers_xml),
        _pkt(0x07, hist_payload),
        _pkt(0x06, notes_xml),
    ])
    path.write_bytes(data)


class SnapGeneParserTest(unittest.TestCase):
    def test_parses_sequence_primers_features_and_compressed_history(self):
        with tempfile.TemporaryDirectory() as folder:
            dna = Path(folder) / "Chimera_Test.dna"
            _build_synthetic_dna(dna, compress_history=True)
            parsed = snapgene_parser.parse_dna_file(dna)
            self.assertEqual(parsed["name"], "Chimera_Test")
            self.assertEqual(parsed["lengthBp"], 1000)
            self.assertEqual(parsed["topology"], "circular")
            self.assertEqual(parsed["gcPercent"], 65.0)
            self.assertEqual(len(parsed["primers"]), 2)
            self.assertEqual(parsed["primers"][0]["bindingSites"][0]["tm"], 56.4)
            self.assertEqual(len(parsed["features"]), 2)
            summary = parsed["planningSummary"]
            self.assertTrue(summary["suggestedHighGC"])
            self.assertEqual(summary["assemblyMethodHint"], "gibson")
            self.assertEqual(summary["detectedBackbones"][0]["name"], "pVEC-801")
            self.assertEqual(summary["detectedBackbones"][0]["enzymes"], ["EcoRI-HF", "AgeI-HF"])
            self.assertEqual(summary["detectedFragments"][0]["name"], "Frag_One")
            self.assertEqual(summary["detectedFragments"][0]["templateName"], "pTMP-101")
            self.assertEqual(summary["detectedFragments"][0]["primerF"], "O101")
            self.assertEqual(summary["detectedFragments"][0]["primerR"], "O102")
            self.assertTrue(summary["missingForPlan"])

    def test_parses_real_snapgene_input_summary_and_oligo_layout(self):
        with tempfile.TemporaryDirectory() as folder:
            dna = Path(folder) / "Fictional_Gibson.dna"
            seq = (b"G" * 500 + b"A" * 500)
            history_xml = b"""<HistoryTree>
              <Node name="Fictional_Gibson.dna" type="DNA" seqLen="1000" operation="gibsonAssembly">
                <InputSummary manipulation="replace" name1="EcoRI" name2="NotI" val1="200" val2="500"/>
                <InputSummary manipulation="overlapAndInsert" val1="0" val2="349"/>
                <Node name="pVEC-Demo.gb" type="DNA" seqLen="950" operation="invalid"/>
                <Node name="Fragment 1" type="DNA" seqLen="350" operation="amplifyFragment">
                  <Features><Feature name="Gene_Demo" type="CDS"/></Features>
                  <Oligo name="Frag1.FOR" sequence="ATGCGTACGT"/>
                  <Oligo name="Frag1.REV" sequence="TGCATGCATG"/>
                  <Node name="pTMP-Demo.dna" type="DNA" seqLen="3000" operation="invalid"/>
                </Node>
              </Node>
            </HistoryTree>"""
            dna.write_bytes(b"".join([
                _pkt(0x09, b"SnapGene" + struct.pack(">HHH", 1, 14, 15)),
                _pkt(0x00, bytes([0x03]) + seq),
                _pkt(0x07, zlib.compress(history_xml)),
            ]))
            parsed = snapgene_parser.parse_dna_file(dna)
            s = parsed["planningSummary"]
            self.assertEqual(s["detectedBackbones"][0]["name"], "pVEC-Demo.gb")
            self.assertEqual(s["detectedBackbones"][0]["enzymes"], ["EcoRI", "NotI"])
            self.assertEqual(s["detectedBackbones"][0]["lengthBp"], 650)  # 950 - (500 - 200)
            self.assertEqual(s["detectedBackbones"][0]["totalPlasmidBp"], 950)
            self.assertEqual(s["detectedBackbones"][0]["excisedStufferBp"], 300)
            self.assertEqual(s["detectedFragments"][0]["primerF"], "Frag1.FOR")
            self.assertEqual(s["detectedFragments"][0]["primerR"], "Frag1.REV")
            self.assertEqual(s["detectedFragments"][0]["templateName"], "pTMP-Demo.dna")
            self.assertEqual(s["detectedFragments"][0]["featureHints"], ["Gene_Demo"])

    def test_rejects_dtd_and_invalid_files(self):
        with tempfile.TemporaryDirectory() as folder:
            bad = Path(folder) / "Evil.dna"
            _build_synthetic_dna(bad, bad_dtd=True)
            with self.assertRaises(ValueError):
                snapgene_parser.parse_dna_file(bad)

            wrong_ext = Path(folder) / "notes.txt"
            wrong_ext.write_text("hello", encoding="utf-8")
            with self.assertRaises(ValueError):
                snapgene_parser.parse_dna_file(wrong_ext)


class PrivateWorkbenchAndCliTest(unittest.TestCase):
    def test_private_server_rejects_demo_and_requires_session_token(self):
        with tempfile.TemporaryDirectory() as folder:
            demo_root = planner_demo.prepare(Path(folder) / "demo")
            with self.assertRaises(ValueError):
                planner_private.serve(demo_root, 0)

            priv_root = Path(folder) / "private-vault"
            with closing(vault.connect(priv_root, create=True, demo=False)):
                pass

            with planner_private.serve(priv_root, 0) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = f"http://127.0.0.1:{server.server_port}"
                try:
                    # Unauthenticated API request must fail with 403
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(base + "/api/state")
                    self.assertEqual(ctx.exception.code, 403)

                    # Authenticated API request succeeds and reports private mode
                    req = urllib.request.Request(base + "/api/state", headers={"X-LabNote-Session": server.token})
                    with urllib.request.urlopen(req) as resp:
                        self.assertEqual(resp.status, 200)
                        body = json.loads(resp.read().decode("utf-8"))
                        self.assertEqual(body["mode"], "private")
                        self.assertEqual(body["notebookName"], "private-vault")
                finally:
                    server.shutdown()
                    thread.join()

    def test_cli_end_to_end_ai_planning_and_private_archive_export(self):
        def run_cli(argv, stdin_obj=None):
            buf = io.StringIO()
            old_stdin = sys.stdin
            try:
                if stdin_obj is not None:
                    sys.stdin = io.StringIO(json.dumps(stdin_obj))
                with redirect_stdout(buf):
                    code = planner_cli.main(argv)
            finally:
                sys.stdin = old_stdin
            self.assertEqual(code, 0)
            return json.loads(buf.getvalue())

        with tempfile.TemporaryDirectory() as folder:
            dna = Path(folder) / "Chimera_Test.dna"
            _build_synthetic_dna(dna)
            parsed = run_cli(["parse-dna", str(dna)])
            self.assertEqual(parsed["files"][0]["lengthBp"], 1000)

            priv_root = Path(folder) / "LabNote-Private-Test"
            with closing(vault.connect(priv_root, create=True, demo=False)):
                pass

            # 1. AI creates a draft modular plan via stdin
            raw = sample_plan("2026-12-22")
            drafted = run_cli(["--home", str(priv_root), "draft"], {"plan": raw, "rev": 0})
            self.assertEqual(drafted["mode"], "private")
            self.assertEqual(drafted["saved"]["status"], "draft")
            self.assertEqual(len(drafted["computed"]["pcr"][0]["groups"]), 2)

            # 2. User finalizes (publishes) the plan in workbench
            with planner_private.private_connection(priv_root) as db:
                st = planner.handle(priv_root, db, {
                    "action": "publish", "op": "user-pub-1", "rev": 1,
                    "plan": planner.state(db)["plans"][0],
                })
                active = st["plans"][0]
                self.assertEqual(active["status"], "active")

            # 3. AI checks today's executable bench items
            today = run_cli(["--home", str(priv_root), "today", "--date", "2026-12-22"])
            self.assertGreaterEqual(len(today["today"]), 5)

            # 4. AI reads latest plan & records bench NanoDrop + completion via update
            got = run_cli(["--home", str(priv_root), "get", raw["id"]])
            cur = got["plan"]
            cur["modules"][3]["exec"]["concentrations"] = {
                "BB1": {"conc": "81.76", "a260_280": "", "a260_230": "", "cutFrom": "Digest", "day": "2026-12-22"},
                "F1": {"conc": "20.39", "a260_280": "", "a260_230": "", "cutFrom": "56°C", "day": "2026-12-22"},
                "F2": {"conc": "12.16", "a260_280": "", "a260_230": "", "cutFrom": "56°C", "day": "2026-12-22"},
                "F3": {"conc": "6.37", "a260_280": "", "a260_230": "", "cutFrom": "54°C", "day": "2026-12-22"},
            }
            cur["modules"][4]["exec"]["done"] = {"CT1": "2026-12-22"}
            updated = run_cli(
                ["--home", str(priv_root), "update", raw["id"]],
                {"rev": cur["revision"], "plan": cur, "summary": "Recorded gel extraction NanoDrop and Alpha assembly"},
            )
            alpha_rxn = updated["computed"]["assemblies"][0]["reactions"][0]
            self.assertEqual(alpha_rxn["ddH2O"], 4.11)

            # 5. Stage English daily note & approve -> automatically exports Markdown + dashboard!
            staged = run_cli(["--home", str(priv_root), "review", "--date", "2026-12-22", "--stage"])
            self.assertIn("confirmation", staged)
            approved = run_cli(["--home", str(priv_root), "approve", staged["draft"], "--confirm", staged["confirmation"]])
            self.assertTrue(approved["approved"])
            self.assertIsNone(approved["warning"])
            self.assertTrue((priv_root / "daily" / "2026-12-22.md").is_file())
            self.assertTrue((priv_root / "dashboard" / "index.html").is_file())
            daily_md = (priv_root / "daily" / "2026-12-22.md").read_text(encoding="utf-8")
            self.assertIn("Alpha-Chimera", daily_md)

    def test_private_and_demo_attachment_upload_and_auth(self):
        import threading
        import urllib.error
        import urllib.request

        # Minimal valid 1x1 PNG bytes
        png_bytes = (
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
            b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
            b"\x00\x00\x00\x00IEND\xaeB`\x82"
        )
        with tempfile.TemporaryDirectory() as folder:
            priv_root = Path(folder) / "LabNote-Private-Img"
            with closing(vault.connect(priv_root, create=True, demo=False)):
                pass
            with planner_private.serve(priv_root, 0) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = f"http://127.0.0.1:{server.server_port}"
                try:
                    # Unauthenticated upload must fail with 403
                    req_unauth = urllib.request.Request(
                        base + "/api/upload", data=png_bytes, method="POST",
                        headers={"Origin": base, "X-LabNote": "planner", "X-File-Name": "test.png"},
                    )
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(req_unauth)
                    self.assertEqual(ctx.exception.code, 403)

                    # Authenticated upload stores byte-identical file under attachments/
                    req_ok = urllib.request.Request(
                        base + "/api/upload", data=png_bytes, method="POST",
                        headers={
                            "Origin": base, "X-LabNote": "planner",
                            "X-LabNote-Session": server.token,
                            "X-File-Name": "My%20Gel%20Photo.png",
                            "Content-Type": "image/png",
                        },
                    )
                    with urllib.request.urlopen(req_ok) as resp:
                        meta = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(meta["originalName"], "My Gel Photo.png")
                    self.assertEqual(meta["bytes"], len(png_bytes))
                    self.assertTrue((priv_root / "attachments" / meta["attachment"]).is_file())

                    # Unauthenticated attachment read must fail with 403
                    with self.assertRaises(urllib.error.HTTPError) as ctx2:
                        urllib.request.urlopen(base + "/api/attachment/" + meta["attachment"])
                    self.assertEqual(ctx2.exception.code, 403)

                    # Authenticated read returns exact original bytes
                    req_get = urllib.request.Request(
                        base + "/api/attachment/" + meta["attachment"],
                        headers={"X-LabNote-Session": server.token},
                    )
                    with urllib.request.urlopen(req_get) as resp:
                        self.assertEqual(resp.read(), png_bytes)

                    # Non-image payload rejected with 400
                    req_bad = urllib.request.Request(
                        base + "/api/upload", data=b"NOT_AN_IMAGE_PAYLOAD", method="POST",
                        headers={"Origin": base, "X-LabNote": "planner", "X-LabNote-Session": server.token},
                    )
                    with self.assertRaises(urllib.error.HTTPError) as ctx3:
                        urllib.request.urlopen(req_bad)
                    self.assertEqual(ctx3.exception.code, 400)
                finally:
                    server.shutdown()
                    thread.join()


if __name__ == "__main__":
    unittest.main()
