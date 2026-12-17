"""Stage a WB editor project and its PNGs. Never resolve paths from project data."""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
import struct
import zlib

import journal
from vault import now, store_file


PNG = b"\x89PNG\r\n\x1a\n"


def _check_png(data):
    """Check a browser's non-interlaced PNG without rendering the image."""
    error = ValueError("Invalid labeled PNG. Export the PNG again from LabNote.")
    if not data.startswith(PNG):
        raise error
    pos = len(PNG)
    stream = zlib.decompressobj()
    remaining = None
    palette = started = ended = False
    while pos + 12 <= len(data):
        size, kind = struct.unpack_from(">I4s", data, pos)
        end = pos + 8 + size
        if end + 4 > len(data) or not kind.isalpha():
            raise error
        if zlib.crc32(memoryview(data)[pos + 4:end]) != struct.unpack_from(">I", data, end)[0]:
            raise error
        chunk = memoryview(data)[pos + 8:end]
        if remaining is None:
            if kind != b"IHDR" or size != 13:
                raise error
            width, height, bits, mode, comp, filt, interlace = struct.unpack(">IIBBBBB", chunk)
            channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}.get(mode)
            if (not width or not height or not channels or comp or filt or interlace
                    or bits not in (1, 2, 4, 8, 16) or (bits < 8 and mode not in (0, 3))
                    or (bits == 16 and mode == 3)):
                raise error
            stride = 1 + (width * channels * bits + 7) // 8
            remaining = height * stride
        elif kind == b"PLTE":
            if palette or started or mode in (0, 4) or not 0 < size <= 768 or size % 3:
                raise error
            palette = True
        elif kind == b"IDAT":
            if ended or (mode == 3 and not palette):
                raise error
            started = True
            try:
                while chunk:
                    block = stream.decompress(chunk, 1024 * 1024)
                    # Each scanline starts with a filter byte, even across chunk boundaries.
                    if max(block[remaining % stride::stride], default=0) > 4:
                        raise error
                    remaining -= len(block)
                    if remaining < 0 or stream.unused_data:
                        raise error
                    chunk = stream.unconsumed_tail
            except zlib.error:
                raise error from None
        elif kind == b"IEND":
            if size or end + 4 != len(data) or remaining or not stream.eof:
                raise error
            return
        elif kind[:1].isupper():  # Duplicate IHDR or unsupported critical chunk.
            raise error
        elif started:
            ended = True
        pos = end + 4
    raise error


def _check_image(source):
    if not isinstance(source, dict) or not isinstance(source.get("data"), str):
        raise ValueError("Expected embedded image data.")
    header, _, content = source["data"].partition(",")
    magic = {"data:image/png;base64": PNG, "data:image/jpeg;base64": b"\xff\xd8\xff",
             "data:image/webp;base64": b"RIFF"}.get(header)
    if not magic or not content:
        raise ValueError("Expected embedded PNG, JPEG or WebP image data.")
    image = base64.b64decode(content, validate=True)
    if not image.startswith(magic) or (magic == b"RIFF" and image[8:12] != b"WEBP"):
        raise ValueError("Project image format mismatch.")
    if source.get("sha256"):
        # The editor hashes the imported bytes. The PNG for a TIFF is only a preview.
        tiff = source.get("originalTiff")
        if tiff:
            if not isinstance(tiff, str) or not tiff.startswith("data:image/tiff;base64,"):
                raise ValueError("Expected embedded TIFF data.")
            image = base64.b64decode(tiff.partition(",")[2], validate=True)
        if hashlib.sha256(image).hexdigest() != source["sha256"]:
            raise ValueError("Project source image checksum mismatch.")


def _check_project(obj, uid, png_hashes):
    if (not isinstance(obj, dict) or obj.get("format") != "labnote.wb"
            or type(obj.get("version")) is not int or obj["version"] != 1):
        raise ValueError("Expected a LabNote WB project (version 1).")
    if obj.get("recordId") not in ("", uid):
        raise ValueError(f"Project recordId does not match {uid}.")
    if obj.get("pngSha256") not in (None, "", *png_hashes):
        raise ValueError("The PNG checksum does not match this project.")

    def entries(data, field, default=None):
        items = data.get(field, default)
        if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
            raise ValueError(f"Expected a list of project {field}.")
        return items

    sources = entries(obj, "sources", [])
    source_ids = set()
    for item in sources:
        sid = item.get("id")
        if not isinstance(sid, str) or not sid.strip() or sid in source_ids:
            raise ValueError("Expected unique image source IDs.")
        _check_image(item)
        entries(item, "lanes", [])
        entries(item, "markers", [])
        source_ids.add(sid)
    found = bool(sources)
    if "sources" in obj and not found:
        raise ValueError("Project has no source images.")
    entries(obj, "lanes", [] if sources else None)
    for row in entries(obj, "rows", [] if sources else None):
        source = row.get("source")
        sid = row.get("sourceId")
        if sid not in ("", None) and (not isinstance(sid, str) or sid not in source_ids):
            raise ValueError("Unknown image source ID.")
        if source is None:  # An unused row may be present in the editable layout.
            continue
        if isinstance(source, dict) and "id" in source and "data" not in source:
            ref = source["id"]
            if not isinstance(ref, str) or ref not in source_ids or (sid and ref != sid):
                raise ValueError("Invalid image source reference.")
            continue
        _check_image(source)
        found = True
    if not found:
        raise ValueError("Project has no source images.")


def stage(root, db, uid, project: Path, pngs: list[Path], *, when, unique_object):
    def wb():
        row = db.execute("SELECT body FROM records WHERE id=?", (uid,)).fetchone()
        record = json.loads(row["body"]) if row else {}
        if record.get("kind") != "run" or record.get("assay") != "WB":
            raise ValueError("Expected an existing WB run ID.")
        return record

    wb()
    if not 1 <= len(pngs) <= 2:
        raise ValueError("Choose one or both PNG views.")
    if not all(p.is_file() for p in [project, *pngs]):
        raise ValueError("All annotation inputs must be readable files.")
    if project.suffix.lower() != ".json" or any(p.suffix.lower() != ".png" for p in pngs):
        raise ValueError("Choose the exported .json project and .png figures.")
    png_hashes = []
    for png in pngs:
        data = png.read_bytes()
        _check_png(data)
        png_hashes.append(hashlib.sha256(data).hexdigest())
    if len(set(png_hashes)) != len(pngs):
        raise ValueError("The two PNG files are identical. Submit only one copy.")
    data = project.read_bytes()
    project_sha = hashlib.sha256(data).hexdigest()
    try:
        _check_project(json.loads(data, object_pairs_hook=unique_object), uid, png_hashes)
    except RecursionError:
        raise ValueError("Invalid project structure.") from None
    del data

    attachments = []
    for path, expected in zip([project, *pngs], [project_sha, *png_hashes]):
        copy = store_file(root, path)
        if copy["sha256"] != expected:
            raise ValueError("Export changed while copying. Recheck the files.")
        attachments.append(copy["source"])

    # Read the current list under the same lock as the initial preview.
    with db:
        db.execute("BEGIN IMMEDIATE")
        old = wb().get("attachments", [])
        new = old + [path for path in attachments if path not in old]
        if old == new:
            raise ValueError(f"All annotation files are already attached to {uid}.")
        figures = ", ".join("PNG " + h[:12] for h in png_hashes)
        reason = f"WB annotation project {project_sha[:12]} and labeled {figures}."
        key = journal.new_draft(db, {"at": now(), "text": reason}, when, f"Figure labels · {uid}")
        return journal.stage_locked(root, db, key, {
            "patches": {uid: {"attachments": new}}, "reason": reason,
        })
