"""Optional offline dashboard smoke test. Needs Playwright with Chromium."""
from pathlib import Path
import json
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urldefrag

from playwright.sync_api import sync_playwright, expect


ROOT = Path(__file__).resolve().parents[1]
PAGES = ["today", "calendar", "culture", "cloning", "experiments", "protocols"]


def check_archive(page):
    for key in ("today", "calendar/2026-12-14", "record/DAY-02"):
        page.evaluate("route => { location.hash = route; render(); }", key)
        page.locator('#content a[href="#record/CT-A/attempt/T03"]').click()
        expect(page.locator('.arc-timeline .marked')).to_have_attribute('data-attempt', 'T03')
    # Exact item search is distinct from a free-text hit or a repeated label.
    page.keyboard.press("Control+k")
    page.locator("#term").fill("DEMO-017")
    expect(page.locator("#results a").first).to_have_attribute("href", "#record/CT-A/candidate/A-02")
    page.keyboard.press("Enter")
    expect(page.locator(".arc-item.marked")).to_have_attribute("data-candidate", "A-02")
    expect(page.locator('[data-attempt="T02"]')).not_to_contain_text("DEMO-017")
    expect(page.locator('[data-attempt="T03"]')).to_contain_text("DEMO-017")
    expect(page.locator(".arc-registered")).to_contain_text("1 explicit reference")
    expect(page.locator(".arc-links h3")).to_have_text(["References 2", "Referenced by 1", "Mutual references 2"])
    page.locator('.arc-registered a[href="#record/INDEX-03/Row%201"]').click()
    expect(page.locator("tr.marked")).to_contain_text("DEMO-017")
    expect(page.locator("tr.marked")).not_to_contain_text("Indigo")
    expect(page.locator(".head")).to_contain_text("Daily note")
    expect(page.locator(".arc-links a.arc-link")).to_have_count(2)
    page.locator('tr.marked a[href="#record/CT-A/candidate/A-02"]').click()
    page.locator('[data-candidate="A-02"] a[href="#record/GEL-01/L2"]').click()
    expect(page.locator("tr.marked")).to_contain_text("A-02")
    if page.viewport_size["width"] < 500:
        assert page.locator(".arc-samples").evaluate("el=>el.scrollWidth <= el.parentElement.clientWidth")
        assert page.locator("tr.marked a.badge").evaluate("el=>el.getBoundingClientRect().right <= innerWidth")
    page.locator('tr.marked a[href="#record/CT-A/candidate/A-02"]').click()
    expect(page.locator(".arc-item.marked")).to_have_attribute("data-candidate", "A-02")
    page.locator('[data-attempt="T02"] a[href="#record/COR-V1"]').click()
    page.locator('.arc-links a[href="#record/CT-A/attempt/T01"]').click()
    expect(page.locator(".arc-timeline .marked")).to_have_attribute("data-attempt", "T01")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.evaluate("location.hash='record/CT-A/candidate/unknown'")
    expect(page.locator(".missing-link")).to_be_visible()
    expect(page.locator(".marked")).to_have_count(0)
    page.evaluate("location.hash='record/MISSING'")
    expect(page.locator("h1")).to_have_text("Record unavailable")


def check_culture(page):
    page.locator('#nav a[href="#culture"]').click()
    log = page.locator("#cc-browser")
    dates = log.locator("thead [data-day]")
    rows = log.locator(".cc-grid tbody tr")
    query = log.locator("#cc-query")
    detail = log.locator("#cc-detail")
    end = log.locator("#cc-date")
    expect(dates).to_have_count(7)
    expect(dates.first).to_have_attribute("data-day", "2026-12-08")
    expect(rows).to_have_count(5)

    # A split changes the branch count without creating extra batch rows.
    query.fill("m08 Mora")
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text("M08")
    cell = rows.locator('[data-key="C-M08@2026-12-09"]')
    expect(cell.locator("small")).to_have_text("+2")
    cell.click()
    expect(detail.locator("[data-entry]")).to_have_count(3)
    for key in ("C-M08P", "C-M08PA", "C-M08PB"):
        expect(detail.locator(f'[data-entry="{key}"]')).to_be_visible()
    # The second branch was still open on Dec 9, even though it has since closed.
    detail.locator(".cc-branches summary").click()
    expect(detail.locator(".cc-branches .cc-active")).to_have_count(2)
    log.locator('[data-key="history-C-M08PB"]').click()
    expect(detail.locator("[data-entry]").first).to_have_attribute("data-entry", "C-M08PB")
    log.locator('[data-filter="Frozen"]').click()
    expect(log.locator("[data-clear]")).to_be_visible()
    log.locator("[data-clear]").click()
    expect(query).to_have_value("")
    for state, labels in [("Frozen", {"R52"}), ("Closed", {"B24"}), ("Active", {"A17", "M08", "V31"})]:
        log.locator(f'[data-filter="{state}"]').click()
        assert set(rows.locator(".cc-identity .mono").all_text_contents()) == labels
    log.locator('[data-filter="All"]').click()

    log.locator('[data-step="-1"]').click()
    expect(end).to_have_value("2026-12-07")
    log.locator('[data-day="2026-12-01"]').click()
    expect(detail).to_contain_text("No updates on this date")
    log.locator('[data-step="-1"]').click()
    expect(end).to_have_value("2026-11-30")
    expect(detail).to_contain_text("No updates in this window")
    log.locator('[data-step="1"]').click()
    expect(end).to_have_value("2026-12-07")
    end.fill("2026-12-13")
    expect(detail.locator(".cc-note-link")).to_have_attribute("href", "#record/DAY-01")
    log.locator("[data-today]").click()
    expect(end).to_have_value("2026-12-14")
    expect(log.locator('thead .cc-today button')).to_have_attribute("aria-pressed", "true")
    expect(detail.locator(".cc-note-link")).to_have_attribute("href", "#record/DAY-02")
    detail.locator(".cc-note-link").click()
    for key in ("OBS-01", "OBS-07"):
        expect(page.locator(f'table a[href="#culture/{key}"]')).to_be_visible()
    page.locator('table a[href="#culture/OBS-07"]').click()
    expect(detail.locator('[data-entry="OBS-07"]')).to_contain_text("70%")

    for day, run in [("08", "IMG-01"), ("10", "WB-01")]:
        log.locator(f'[data-key="C-A17@2026-12-{day}"]').click()
        detail.locator(f'.cc-run[href="#record/{run}"]').click()
        expect(page.locator(".head .mono")).to_have_text(run)
        page.locator('#nav a[href="#culture"]').click()

    # A record deep link must override a previous, incompatible search and week.
    query.fill("B24")
    log.locator('[data-step="-1"]').click()
    page.keyboard.press("Control+k")
    page.locator("#term").fill("OBS-01")
    page.locator('#results a[href="#record/OBS-01"]').click()
    page.locator('a[href="#culture/OBS-01"]').click()
    expect(query).to_have_value("")
    expect(rows.locator('[data-select="OBS-01"].cc-event')).to_have_attribute("aria-pressed", "true")
    expect(detail.locator('[data-entry="OBS-01"]')).to_contain_text("60%")
    detail.locator(".cc-path summary").click()
    detail.locator('.cc-path [data-select="C-A17"]').click()
    expect(end).to_have_value("2026-12-03")
    expect(detail.locator('[data-entry="C-A17"]')).to_be_visible()
    detail.locator(".cc-history a").click()
    expect(page.locator('table a[href="#culture/OBS-01"]')).to_be_visible()
    expect(page.locator('table a[href="#record/IMG-01"]')).to_be_visible()
    page.locator('#nav a[href="#culture"]').click()
    log.locator("[data-today]").click()


def check(browser, home, demo):
    args = ["demo", "--date", "2026-12-14"] if demo else ["init", "--confirm"]
    cmd = [sys.executable, str(ROOT / "scripts/labnote.py"), "--home", str(home)]
    index = Path(json.loads(subprocess.check_output(cmd + args))["dashboard"])
    editor_html = index.with_name("annotation.html").read_text(encoding="utf-8")
    assert "__WB_TIFF__" not in editor_html
    assert (ROOT / "scripts" / "wb_tiff.js").read_text(encoding="utf-8") in editor_html
    page = browser.new_page(viewport={"width": 1366, "height": 950})
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("request", lambda req: errors.append("Unexpected request: " + req.url))
    # No server or file URL permission is needed to exercise the renderer.
    page.set_content(index.read_text(encoding="utf-8"))
    expect(page.locator("h1")).to_have_text("Today")
    links = set()
    records = page.evaluate("data.records")
    ids = {r["id"] for r in records}
    for route in [*PAGES, *[f"record/{r['id']}" for r in records]]:
        page.evaluate("key => { location.hash = key; render(); }", route)
        expect(page.locator("h1")).to_be_visible()
        links.update(page.locator("a").evaluate_all("xs=>xs.map(x=>x.getAttribute('href'))"))
        editor = page.locator("a.wb-labels")
        if route == "experiments":
            expect(editor).to_have_attribute("href", "annotation.html")
            expect(editor).to_have_attribute("target", "_blank")
        if route.startswith("record/"):
            key = route.split("/")[1]
            record = next(r for r in records if r["id"] == key)
            expect(page.locator("h1")).to_have_text(record["title"])
            if record.get("assay") == "WB":
                expect(editor).to_have_attribute("href", f"annotation.html#{key}")
                expect(editor).to_have_attribute("target", "_blank")
            else:
                expect(editor).to_have_count(0)
    for link in links:
        if link.startswith("#record/"):
            assert link.split("/")[1] in ids, link
        elif not link.startswith("#"):
            path = (index.parent / unquote(urldefrag(link).url)).resolve()
            assert path.is_relative_to(home) and path.is_file(), link

    if demo:
        page.locator('#nav a[href="#cloning"]').click()
        page.locator('a[href="#record/GEL-01/L3"]').click()
        expect(page.locator("tr.marked")).to_contain_text("B-01")
        page.keyboard.press("Control+k")
        page.locator("#term").fill("B24 image index")
        page.locator('#results a[href="#record/IMG-02"]').click()
        expect(page.locator("h1")).to_have_text("B24 image index")
        page.locator('#nav a[href="#experiments"]').click()
        page.locator('a[href="#experiments/PCR"]').click()
        page.locator('#content a[href="#record/PCR-01"]').click()
        expect(page.locator(".ln-well")).to_have_count(4)
        page.locator('#nav a[href="#protocols"]').click()
        page.locator("summary").click()
        expect(page.locator('a[href="#record/IDX-01"]')).to_be_visible()
        check_culture(page)
        check_archive(page)

    page.set_viewport_size({"width": 390, "height": 800})
    for route in PAGES:
        page.locator("#menu").click()
        page.locator(f'#nav a[href="#{route}"]').click()
        expect(page.locator("#menu")).to_have_attribute("aria-expanded", "false")
        if route == "culture":
            expect(page.locator("h1")).to_have_text("Cell Culture")
            if demo:
                expect(page.locator(".cc-grid thead [data-day]")).to_have_count(3)
                page.locator('[data-key="C-A17@2026-12-14"]').click()
                expect(page.locator('.cc-history [data-select="OBS-01"]')).to_have_attribute("aria-pressed", "true")
                assert page.locator(".cc-grid").evaluate("el=>el.scrollWidth <= el.clientWidth")
                page.set_viewport_size({"width": 320, "height": 670})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                assert page.locator(".cc-grid").evaluate("el=>el.scrollWidth <= el.clientWidth")
                page.set_viewport_size({"width": 390, "height": 800})
            else:
                expect(page.locator("#content")).to_contain_text("No cultures recorded")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), route
    if demo:
        page.set_viewport_size({"width": 320, "height": 670})
        check_archive(page)
    else:
        for option in ("--title", "--protocol-template"):
            new = json.loads(subprocess.check_output(cmd + ["jot", option, "Generic Index"],
                                                     input=b"Private draft body"))
        outline = [dict(type="section", title="Sources <A>", scope="Per document", description="File label"),
                   dict(type="module", title="Index", scope="Shared", description="Shared references")]
        subprocess.check_output(cmd + ["outline", new["draft"], "--revision", "1"],
                                input=json.dumps(outline).encode("utf-8"))
        page.goto("about:blank")
        page.set_content(index.read_text(encoding="utf-8"))
        page.get_by_role("link", name="View in Protocol Library").click()
        expect(page.locator("h1")).to_have_text("Protocol Library")
        expect(page.get_by_text("Generic Index", exact=True)).to_have_count(1)
        expect(page.locator(".review .badge")).to_have_text("Draft")
        expect(page.locator("#content")).not_to_contain_text("No protocols yet")
        page.get_by_role("link", name="View outline").click()
        expect(page.locator("h1")).to_have_text("Generic Index")
        expect(page.locator(".doc-outline h3")).to_have_text(["Sources <A>", "Index"])
        expect(page.locator(".doc-outline .version")).to_have_text("No version selected")
        expect(page.locator("#content")).not_to_contain_text("Private draft body")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    print(f"{len(PAGES)} views, {len(records)} records, {len(links)} distinct links checked.")
    page.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as api:
        browser = api.chromium.launch(executable_path=shutil.which("chromium"))
        for demo in (True, False):
            check(browser, Path(folder).resolve() / ("sample" if demo else "empty"), demo)
        browser.close()
