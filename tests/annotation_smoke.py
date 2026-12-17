"""Optional offline editor walkthrough. Run with Playwright and Chromium installed."""
import base64
import json
from pathlib import Path
import shutil
import struct
import sys
from xml.etree import ElementTree as ET
import zlib

from playwright.sync_api import expect, sync_playwright


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import vault


WIDTH, HEIGHT = 480, 240
PNG = b"\x89PNG\r\n\x1a\n"
WHOLE_LABEL, PANEL_LABEL = "Grid-A", "Tile-B"


def checkerboard():
    """Generate a small, lossless, geometric fixture entirely in memory."""
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))

    header = struct.pack(">IIBBBBB", WIDTH, HEIGHT, 8, 0, 0, 0, 0)
    raster = b"".join(
        b"\0" + bytes(40 if (x // 30 + y // 30) % 2 else 230 for x in range(WIDTH))
        for y in range(HEIGHT)
    )
    return PNG + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raster)) + chunk(b"IEND", b"")


def download(page, selector, suffix):
    with page.expect_download() as pending:
        page.locator(selector).click()
    item = pending.value
    assert item.suggested_filename.lower().endswith(suffix), item.suggested_filename
    content = item.path().read_bytes()
    item.delete()
    return item.suggested_filename, content


def label_input(page):
    return page.locator("input[data-lane]:not([type=number]):visible, textarea[data-lane]:visible").first


def edit_label(page, text):
    label_input(page).fill(text)
    label_input(page).blur()
    expect(label_input(page)).to_have_value(text)


def export_view(page, label, other):
    expect(page.locator("#workspace")).to_be_visible()
    svg_name, svg = download(page, "#svg", ".svg")
    root = ET.fromstring(svg)
    assert root.tag.split("}")[-1] == "svg"
    # An embedded bitmap or title alone does not count as selectable text.
    text = " ".join("".join(node.itertext()) for node in root.iter()
                    if node.tag.split("}")[-1] == "text")
    assert label in text and other not in text, (svg_name, text)
    png_name, png = download(page, "#png", ".png")
    assert png.startswith(PNG) and png[12:16] == b"IHDR" and png[-8:-4] == b"IEND"
    assert all(struct.unpack_from(">II", png, 16))
    return svg_name, png_name


def crop_once(page):
    page.locator("button[data-crop-marker]").first.click()
    canvas = page.locator("#cropCanvas")
    expect(canvas).to_be_visible()
    canvas.scroll_into_view_if_needed()
    rect = canvas.bounding_box()
    assert rect and rect["width"] > 0 and rect["height"] > 0
    mouse = page.mouse
    mouse.move(rect["x"] + 0.025 * rect["width"], rect["y"] + 0.2 * rect["height"])
    mouse.down()
    mouse.move(rect["x"] + 0.83 * rect["width"], rect["y"] + 0.68 * rect["height"], steps=12)
    mouse.up()
    page.locator("#applyCrop").click()
    expect(canvas).not_to_be_visible()
    expect(label_input(page)).to_be_visible()


def check_project(data, original):
    saved = json.loads(data)
    assert saved["format"] == "labnote.wb" and saved["version"] == 1
    assert len(saved["sources"]) == 1
    source = saved["sources"][0]
    header, payload = source["data"].split(",", 1)
    assert header == "data:image/png;base64"
    assert base64.b64decode(payload, validate=True) == original, "Source bytes changed"
    assert source["markers"] and all({"name", "weight", "y"} <= marker.keys()
                                     for marker in source["markers"])
    assert source["lanes"][0]["label"] == WHOLE_LABEL
    assert saved["lanes"][0]["label"] == PANEL_LABEL
    linked = [row for row in saved["rows"] if (row.get("source") or {}).get("id") == source["id"]]
    assert len(linked) == 1, "Expected one crop linked to the imported image"
    crop = linked[0]["crop"]
    assert 0 < crop["x"] and 0 < crop["y"], crop
    assert 0 < crop["w"] < WIDTH and 0 < crop["h"] < HEIGHT, crop
    assert crop["x"] + crop["w"] <= WIDTH and crop["y"] + crop["h"] <= HEIGHT, crop
    return source["markers"], source["lanes"], saved["lanes"], crop


def phone_layout(page):
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 844})
        for button, label in (("#wholeMode", WHOLE_LABEL), ("#panelMode", PANEL_LABEL)):
            page.locator(button).click()
            expect(label_input(page)).to_have_value(label)
            expect(page.locator("#workspace")).to_be_visible()
            metrics = page.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]")
            assert metrics[0] <= metrics[1], (button, width, metrics)


def main():
    html = vault.annotation_page()
    raw = checkerboard()
    errors = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))

        def editor():
            # A fresh context on each load rules out live state masking a failed restore.
            context = browser.new_context(offline=True, service_workers="block",
                                          accept_downloads=True, viewport={"width": 1366, "height": 960})
            context.route("**/*", lambda route: route.abort())
            page = context.new_page()
            page.set_default_timeout(15000)
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("request", lambda request: errors.append(request.url)
                    if request.url.startswith(("https:", "http:", "file:")) else None)
            page.set_content(html)
            page.evaluate("document.fonts.ready")
            return page

        page = editor()
        page.locator("#rawFiles").set_input_files(
            {"name": "grid.png", "mimeType": "image/png", "buffer": raw})
        page.locator("#wholeMode").click()
        expect(page.locator("button[data-crop-marker]").first).to_be_enabled()
        edit_label(page, WHOLE_LABEL)
        crop_once(page)
        expect(label_input(page)).to_have_value(WHOLE_LABEL)
        edit_label(page, PANEL_LABEL)
        panel = export_view(page, PANEL_LABEL, WHOLE_LABEL)
        page.locator('button[data-act="locate"]').click()
        expect(page.locator("#showRegions")).to_be_checked()
        expect(label_input(page)).to_have_value(WHOLE_LABEL)
        whole = export_view(page, WHOLE_LABEL, PANEL_LABEL)
        assert all(a != b for a, b in zip(whole, panel)), (whole, panel)
        name, data = download(page, "#saveProject", ".labnote.json")
        before = check_project(data, raw)
        # The locator must never change exported output, even when visible.
        _, marked = download(page, "#png", ".png")
        page.locator("#showRegions").uncheck()
        _, unmarked = download(page, "#png", ".png")
        assert marked == unmarked
        page.locator("#panelMode").click()
        _, cropped = download(page, "#svg", ".svg")
        embedded = ET.fromstring(cropped).findall("{http://www.w3.org/2000/svg}image")
        assert len(embedded) == 1
        payload = embedded[0].get("{http://www.w3.org/1999/xlink}href").split(",", 1)[1]
        assert struct.unpack_from(">II", base64.b64decode(payload), 16) == (before[-1]["w"], before[-1]["h"])
        page.context.close()

        page = editor()
        page.locator("#openFile").set_input_files(
            {"name": name, "mimeType": "application/json", "buffer": data})
        page.locator("#wholeMode").click()
        expect(label_input(page)).to_have_value(WHOLE_LABEL)
        page.locator("#panelMode").click()
        expect(label_input(page)).to_have_value(PANEL_LABEL)
        _, reopened = download(page, "#saveProject", ".labnote.json")
        assert check_project(reopened, raw) == before, "Round trip changed annotations or crop"
        phone_layout(page)
        page.context.close()
        page = editor()
        page.locator("#panelMode").click()
        page.locator("#rawFiles").set_input_files([
            {"name": f"strip-{i}.png", "mimeType": "image/png", "buffer": raw}
            for i in range(3)
        ])
        expect(page.locator("#png")).to_be_enabled()
        expect(page.locator('button[data-act="locate"]')).to_have_count(0)
        page.locator('button[data-act="down"]').first.click()
        _, saved = download(page, "#saveProject", ".labnote.json")
        strips = json.loads(saved)
        assert len(strips["sources"]) == 3 and all(s["kind"] == "strip" for s in strips["sources"])
        assert strips["rows"][0]["source"]["id"] == strips["sources"][1]["id"]
        page.locator("#wholeMode").click()
        expect(page.locator("#png")).to_be_disabled()
        page.context.close()
        browser.close()
    assert not errors, errors
    print("Offline editor passed: source bytes, crop, labels, SVG/PNG, project restore, phone widths.")


if __name__ == "__main__":
    main()
