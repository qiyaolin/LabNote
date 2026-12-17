"""Synthetic document fixtures for the read-only protocol importer."""

import importlib.util
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from imports import extract


def example_pdf(content):
    # A complete one-page fixture, independent of external document writers.
    parts = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content),
    ]
    pdf = b"%PDF-1.4\n"
    xref = b"xref\n0 6\n0000000000 65535 f \n"
    for index, part in enumerate(parts, 1):
        xref += b"%010d 00000 n \n" % len(pdf)
        pdf += b"%d 0 obj\n%s\nendobj\n" % (index, part)
    return pdf + xref + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % len(pdf)


class TestImports(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)

    def test_utf8_read_only(self):
        for ext in ("md", "TXT", "markdown"):
            path = self.root / ("draft." + ext)
            original = "\ufeff记录\r\n\r\nNotes\r\n".encode()
            path.write_bytes(original)
            self.assertEqual(extract(path), "记录\n\nNotes")
            self.assertEqual(path.read_bytes(), original)

    def test_invalid_sources(self):
        with self.assertRaisesRegex(ValueError, "not found"):
            extract(self.root / "missing.txt")
        for filename, contents, error in (
            ("empty.txt", b" \t\r\n", "No readable"),
            ("binary.md", b"\xff", "UTF-8"),
            ("other.txt", b"x\x00y\x00", "binary"),
            ("legacy.doc", b"x", "convert"),
            ("not-a-doc.docx", b"?", "DOCX"),
        ):
            with self.subTest(filename):
                path = self.root / filename
                path.write_bytes(contents)
                with self.assertRaisesRegex(ValueError, "(?i)" + error):
                    extract(path)

    def test_word_order_and_format(self):
        path = self.root / "notes.DOCX"
        body = """<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:body>
              <w:p><w:r><w:t>Head</w:t></w:r><w:r><w:t>ing</w:t></w:r></w:p>
              <w:tbl>
                <w:tr><w:tc><w:p><w:r><w:t>Left</w:t></w:r></w:p></w:tc>
                      <w:tc><w:p><w:r><w:t>Right</w:t></w:r></w:p></w:tc></w:tr>
                <w:tr><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>内容</w:t></w:r></w:p></w:tc></w:tr>
              </w:tbl>
              <w:p><w:r><w:t>End</w:t><w:br/><w:t>Ref</w:t><w:tab/><w:t>1</w:t></w:r></w:p>
            </w:body>
        </w:document>"""
        with ZipFile(path, "w") as archive:
            archive.writestr("word/document.xml", body)
        self.assertEqual(extract(path), "Heading\nLeft\tRight\n\t内容\nEnd\nRef\t1")
        self.assertEqual(list(self.root.iterdir()), [path])

    def test_missing_pdf_tools(self):
        path = self.root / "example.pdf"
        path.write_bytes(example_pdf(b""))
        with patch.dict(sys.modules, {"pypdf": None}), patch("imports.subprocess.run", side_effect=FileNotFoundError):
            with self.assertRaisesRegex(ValueError, "pypdf or"):
                extract(path)

    def test_corrupt_sources(self):
        word = self.root / "bad.docx"
        with ZipFile(word, "w") as archive:
            archive.writestr("word/document.xml", "<broken>")
        with self.assertRaisesRegex(ValueError, "damage"):
            extract(word)
        pdf = self.root / "bad.pdf"
        pdf.write_bytes(b"broken")
        failed = subprocess.CalledProcessError(1, "pdftotext")
        with patch.dict(sys.modules, {"pypdf": None}), patch("imports.subprocess.run", side_effect=failed):
            with self.assertRaisesRegex(ValueError, "damage"):
                extract(pdf)

    @unittest.skipUnless(importlib.util.find_spec("pypdf") or shutil.which("pdftotext"), "No PDF reader")
    def test_pdf_text_and_blank(self):
        path = self.root / "-file with spaces.pdf"
        path.write_bytes(example_pdf(b"BT /F1 12 Tf 10 200 Td (Sample text) Tj ET"))
        self.assertEqual(extract(path).strip(), "Sample text")
        if shutil.which("pdftotext"):
            with patch.dict(sys.modules, {"pypdf": None}):
                self.assertEqual(extract(path).strip(), "Sample text")
        path.write_bytes(example_pdf(b""))
        with self.assertRaisesRegex(ValueError, "OCR"):
            extract(path)
