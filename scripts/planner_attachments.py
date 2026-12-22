"""Safe local attachment storage for gel photos in LabNote planner servers.

Stores uploaded images byte-for-byte under `<root>/attachments/<sha256><ext>`,
validating magic bytes, file size, and attachment filenames strictly to keep
raw binary images out of SQLite JSON blobs while preserving immutable originals.
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import unquote

import vault

MAX_IMAGE_BYTES = 16 * 1024 * 1024  # 16 MiB
ATTACHMENT_RE = re.compile(r"^[0-9a-f]{64}\.(png|jpg|webp|tif)$")

MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".tif": "image/tiff",
}


def detect_image_format(data: bytes) -> tuple[str, str]:
    """Identify supported gel image formats strictly from file magic bytes."""
    if not isinstance(data, (bytes, bytearray)) or len(data) < 12:
        raise ValueError("图片文件过小或已损坏。")
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError("单张实拍胶图上限为 16 MiB。")
    head = bytes(data[:12])
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png", "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg", "image/jpeg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp", "image/webp"
    if head[:4] in (b"II*\x00", b"MM\x00*"):
        return ".tif", "image/tiff"
    raise ValueError("仅支持 PNG、JPEG、WebP 或单页 TIFF 格式的实拍胶图。")


def clean_original_name(raw_name: str | None, fallback_ext: str) -> str:
    """Preserve user's original filename cleanly without path separators or control chars."""
    text = unquote(raw_name or "").strip()
    text = text.replace("\\", "/").rsplit("/", 1)[-1]
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", text).strip()
    if not text or text in (".", ".."):
        return f"gel-photo{fallback_ext}"
    if len(text) > 180:
        stem, dot, ext = text.rpartition(".")
        if dot and len(ext) <= 10:
            text = f"{stem[:165]}.{ext}"
        else:
            text = text[:180]
    return text


def store_image_bytes(root: Path, data: bytes, original_name: str | None = None) -> dict:
    """Atomically store verified gel photo bytes under `<root>/attachments/`."""
    ext, mime = detect_image_format(data)
    clean_name = clean_original_name(original_name, ext)
    folder = vault.local(root, "attachments")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)

    sha = hashlib.sha256(data).hexdigest()
    filename = f"{sha}{ext}"
    relative = f"attachments/{filename}"
    target = vault.local(root, relative)

    if target.exists():
        vault.verify_file(root, relative, sha)
    else:
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as temp:
            tmp = Path(temp.name)
            try:
                temp.write(data)
                temp.flush()
            except BaseException:
                temp.close()
                tmp.unlink(missing_ok=True)
                raise
        try:
            os.replace(tmp, target)
        finally:
            tmp.unlink(missing_ok=True)

    return {
        "attachment": filename,
        "originalName": clean_name,
        "mime": mime,
        "bytes": len(data),
        "sha256": sha,
    }


def read_attachment(root: Path, filename: str) -> tuple[bytes, str]:
    """Read a previously stored gel image attachment safely by validated filename."""
    if not isinstance(filename, str) or not ATTACHMENT_RE.match(filename):
        raise ValueError("附件文件名无效。")
    target = vault.local(root, f"attachments/{filename}")
    if not target.is_file():
        raise FileNotFoundError("找不到对应的实拍胶图附件。")
    ext = "." + filename.rsplit(".", 1)[1]
    mime = MIME_BY_EXT[ext]
    return target.read_bytes(), mime
