"""Exercise the offline manual transcription example in Chromium with Playwright."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright


SOURCE = Path(__file__).resolve().parent


def inspect(browser, markup, width):
    errors = []

    def block(request):
        errors.append(request.request.url)
        request.abort()

    def load():
        tab = browser.new_page(
            viewport={"width": width, "height": 780},
            is_mobile=width < 500, has_touch=width < 500, accept_downloads=True,
        )
        tab.set_default_timeout(3500)
        tab.on("pageerror", lambda ex: errors.append(str(ex)))
        tab.route("**/*", block)
        tab.set_content(markup)
        return tab

    def action(name):
        return page.locator(f'[data-action="{name}"]:visible').first

    def field(row, key="c"):
        return page.locator(f'input[data-id="{row}"][data-key="{key}"]')

    def write(row, key, value):
        control = field(row, key)
        control.fill(value)
        control.blur()

    def count(n):
        expect(page.locator("[data-count]:visible").first).to_contain_text(
            re.compile(rf"{n}\s*/\s*6")
        )

    def fit(state):
        span = page.evaluate("document.documentElement.scrollWidth")
        assert span <= width, (width, state, span)
        assert not errors, errors

    def preview():
        box = page.locator("[data-draft]:visible").first
        expect(box).to_be_visible()
        return box.evaluate("el => el.value ?? el.innerText")

    def download():
        with page.expect_download() as event:
            action("save").click()
        data = event.value.path().read_bytes()
        outer = json.loads(data)
        return data, outer.get("book", outer)

    page = load()
    count(2)
    expect(page.locator('input[data-key="c"]:visible')).to_have_count(6)
    expect(field("R01")).to_have_value("24.80")
    expect(field("R03", "b")).to_be_hidden()
    fit("initial")

    # Enter advances within the concentration column. Blank ratios never block it.
    field("R03").fill("31.700")
    field("R03").press("Enter")
    expect(field("R04")).to_be_focused()
    count(3)
    write("R04", "c", "foo")
    expect(field("R04")).to_have_attribute("aria-invalid", "true")
    count(3)
    fit("invalid")
    # An invalid entry must not leak into a preview, even if it is still shown
    # on the editing surface. Blocking the preview is also a safe outcome.
    if action("draft").is_enabled():
        action("draft").click()
        if page.locator("[data-draft]:visible").count():
            assert "foo" not in preview()
            action("entry").click()
    write("R04", "c", "12.50")
    expect(field("R04")).not_to_have_attribute("aria-invalid", "true")
    count(4)

    # Cover c only, c+a, c+b and c+a+b on different rows.
    if not field("R03", "a").is_visible():
        action("ratios").click()
    expect(field("R02", "a")).not_to_have_value("")
    write("R03", "b", "1.47")
    write("R04", "a", "1.36")
    write("R04", "b", "1.04")
    count(4)
    expect(field("R03", "a")).to_have_value("")
    expect(field("R01", "b")).to_have_value("")
    fit("expanded")
    action("ratios").click()
    expect(field("R04", "b")).to_be_hidden()
    write("R03", "c", "32.800")
    expect(field("R04")).to_have_value("12.50")
    expect(field("R05")).to_have_value("")
    count(4)
    action("undo").click()
    expect(field("R03")).to_have_value("31.700")
    count(4)
    write("R03", "c", "32.800")
    # Clearing a concentration cannot move the ratios or count them as a reading.
    write("R03", "c", "")
    count(3)
    expect(field("R03", "b")).to_have_value("1.47")
    write("R03", "c", "32.800")
    count(4)

    action("history").click()
    history = page.locator("[data-history]:visible").first
    expect(history).to_contain_text("31.700")
    expect(history).to_contain_text("32.800")
    fit("history")
    action("entry").click()
    action("draft").click()
    text = preview()
    assert not re.search(r"[\u4e00-\u9fff]", text), text
    for token in ("24.80", "32.800", "12.50", "1.47", "1.36", "1.04",
                  "ng/µL", "A260/A280", "A260/A230"):
        assert token in text, (token, text)
    for token in ("foo", "31.700", "R05", "R06"):
        assert token not in text, (token, text)
    assert text.count("R03") == text.count("32.800") == 1
    with page.expect_download() as d:
        action("text").click()
    assert d.value.path().read_text(encoding="utf-8") == text
    fit("draft")
    action("day").click()
    expect(page.locator("[data-dayline]")).to_contain_text("4 / 6")
    page.locator('[data-target="Indigo"]').click()
    expect(page.locator("input[data-key=c]:visible")).to_have_count(2)
    expect(field("R03")).to_have_value("32.800")
    expect(field("R04")).to_have_value("12.50")
    fit("group")
    page.locator('[data-group="all"]').click()
    expect(page.locator("input[data-key=c]:visible")).to_have_count(6)

    data, book = download()
    rows = {row["id"]: row for row in book["rows"]}
    assert len(rows) == 6
    assert rows["R01"]["c"] == "24.80"
    assert rows["R01"]["a"] == rows["R01"]["b"] == rows["R02"]["b"] == ""
    assert rows["R03"]["c"] == "32.800" and rows["R03"]["b"] == "1.47"
    assert rows["R03"]["a"] == ""
    assert [rows["R04"][k] for k in "cab"] == ["12.50", "1.36", "1.04"]
    assert all(rows[r][k] == "" for r in ("R05", "R06") for k in "cab")
    assert "foo" not in json.dumps(book["log"])
    assert any(
        item["id"] == "R03" and item["key"] == "c"
        and item["before"] == "31.700" and item["after"] == "32.800"
        for item in book["log"]
    )
    def restore(payload):
        page.locator('input[type="file"]').set_input_files(
            {"name":"test.readings.json", "mimeType":"application/json", "buffer":payload}
        )

    # Saving can be cancelled by the browser. It must not remove the guard.
    restore(data)
    expect(page.locator('[data-replace]')).to_be_visible()
    action("cancel").click()
    expect(field("R03")).to_have_value("32.800")
    corrupt = json.loads(data)
    corrupt["rows"][2]["c"] = "77"
    restore(json.dumps(corrupt).encode())
    expect(page.locator('[data-error]')).to_be_visible()
    expect(field("R03")).to_have_value("32.800")
    write("R03", "c", "44.0")
    restore(data)
    action("replace").click()
    expect(field("R03")).to_have_value("32.800")
    assert not errors,errors
    page.close()

    # Restore in an isolated page so in-memory state cannot mask failed imports.
    page = load()
    count(2)
    restore(data)
    count(4)
    expect(field("R03")).to_have_value("32.800")
    if not field("R03", "b").is_visible():
        action("ratios").click()
    expect(field("R03", "b")).to_have_value("1.47")
    expect(field("R04", "a")).to_have_value("1.36")
    fit("restored")
    assert download()[1] == book
    action("draft").click()
    assert preview() == text
    fit("restored draft")
    page.close()
    print("PASS", width, "entry, undo, one current value per sample, history, text, groups, JSON guard & round trip")


def main():
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        subprocess.run([sys.executable, SOURCE / "build.py", folder], check=True)
        markup = (Path(folder) / "LabNote-Readings.html").read_text(encoding="utf-8")
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        try:
            for width in (1024, 390, 320, 1360):
                inspect(browser, markup, width)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
