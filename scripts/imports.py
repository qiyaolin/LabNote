"""Read protocol source text for review, without executing or storing it."""

import subprocess
import zlib
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile


def _docx(path: Path) -> str:
    try:
        with ZipFile(path) as doc:
            root = ET.fromstring(doc.read("word/document.xml"))
    except (BadZipFile, zlib.error, EOFError, RuntimeError, ET.ParseError, LookupError, ValueError) as exc:
        raise ValueError("Cannot read this DOCX. Check for damage or password protection.") from exc

    # Derive the namespace from the root to support both strict and transitional OOXML.
    w = root.tag.removesuffix("document")
    body = root.find(w + "body")
    if body is None:
        raise ValueError("DOCX has no document body. Re-save it as a Word document.")

    def blocks(container):
        for node in container:
            if node.tag == w + "p":
                parts = []
                for run in node.iter():
                    if run.tag == w + "t":
                        parts.append(run.text or "")
                    elif run.tag == w + "tab":
                        parts.append("\t")
                    elif run.tag in (w + "br", w + "cr"):
                        parts.append("\n")
                yield "".join(parts)
            elif node.tag == w + "tr":
                yield "\t".join(" ".join(blocks(cell)) for cell in node.findall(w + "tc"))
            elif node.tag in (w + "tbl", w + "sdt", w + "sdtContent", w + "customXml", w + "ins"):
                yield from blocks(node)

    return "\n".join(blocks(body))


def _pdf(path: Path) -> str:
    # A valid PDF can be unreadable by one engine and work with the other.
    try:
        from pypdf import PdfReader
    except ImportError:
        PdfReader = None
    if PdfReader:
        try:
            with path.open("rb") as stream:
                reader = PdfReader(stream)
                text = "\n\n".join(page.extract_text() or "" for page in reader.pages)
            if text.strip():
                return text
        except Exception:
            # Third-party parsers can raise a variety of decoding errors.
            pass
    try:
        result = subprocess.run(
            ["pdftotext", "-layout", "-enc", "UTF-8", str(path.resolve()), "-"],
            check=True, stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
        )
        return result.stdout.decode("utf-8").replace("\f", "\n")
    except FileNotFoundError as exc:
        if PdfReader is None:
            raise ValueError("PDF import requires pypdf or the pdftotext utility.") from exc
    except (OSError, subprocess.SubprocessError, UnicodeError):
        pass
    raise ValueError("Cannot extract PDF text. Check for damage, encryption or a scan requiring OCR.")


def extract(path: Path) -> str:
    """Return untrusted source text in reading order or raise ValueError."""
    path = Path(path)
    suffix = path.suffix.lower()
    try:
        if not path.is_file():
            raise ValueError(f"Source file not found: {path}")
        if suffix in {".txt", ".md", ".markdown"}:
            text = path.read_text(encoding="utf-8-sig")
        elif suffix == ".docx":
            text = _docx(path)
        elif suffix == ".pdf":
            text = _pdf(path)
        else:
            raise ValueError("Use .docx, .pdf, .txt or .md. Convert legacy .doc files to .docx first.")
    except UnicodeError as exc:
        raise ValueError("Save the source text as UTF-8 and try again.") from exc
    except OSError as exc:
        raise ValueError(f"Cannot read {path.name}: {exc.strerror or exc}") from exc
    if not text.strip():
        raise ValueError("No readable text found. For scanned pages, supply reviewed OCR text.")
    if "\x00" in text:
        raise ValueError("Unexpected binary content. Supply a document or UTF-8 text file.")
    return text.strip("\r\n")
