"""Check the shared record across attempts, dates and both demo surfaces."""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

source=Path(__file__).resolve().parent

def test(browser,html,inline):
    p=browser.new_page(accept_downloads=True,viewport={"width":1024,"height":900})
    p.set_default_timeout(3000)
    q=p.locator
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",lambda r:(errors.append(r.request.url),r.abort()))
    p.set_content(html)
    def act(k):q(f'[data-act="{k}"]').first.click()
    def go(k):q(f'[data-go="{k}"]').click()
    def field(k):return q(f'[data-field="{k}"]')
    def edit(k,v):field(k).fill(v);field(k).blur()
    def positions():return q("[data-pos]").evaluate_all("xs=>xs.map(x=>+x.dataset.pos)")
    def export(click):
        with p.expect_download() as dl:click()
        return dl.value.path().read_bytes()
    def snapshot():return json.loads(export(lambda:go("save")))["book"]
    def gel():return next(j for j in snapshot()["jobs"] if j["id"]=="CL-015")
    q('[data-day]').fill('2026-12-15');q('[data-day]').blur()
    act('work:CL-015');act('focus:B1')
    assert positions()==[1,4,5]
    expect(q('.side .count').first).to_contain_text("4 / 6")
    edit("obs:L5","Separate observation.")
    edit("judge:L5","Owner note.")
    act("focus:A3")
    assert positions()==[1,2,3]
    assert 'B-01' not in q('.ledger').inner_text()
    act("lane");edit("pos","4");field("owner").select_option("marker");act("apply")
    expect(q("[data-error]")).to_contain_text('已经登记')
    edit("pos","6");act("apply")
    assert positions()==[1,2,3,6]
    edit("obs:L6","Reference index B")
    act("editlane:L3");field("owner").select_option("S3");act("apply")
    assert positions()==[1,2,6]
    act("focus:B1")
    assert positions()==[1,3,4,5,6]
    expect(field("obs:L6")).to_have_value("Reference index B")
    act("editlane:L4");field("owner").select_option("S2");act("apply")
    assert positions()==[1,3,5,6]
    act("editlane:L5");edit("ref","Individual r1");act("apply")
    expect(field("judge:L5")).to_have_value("")
    edit("judge:L5","Individual assessment.")
    act("ref");edit("ref","Reference r2");act("apply")
    expect(field("judge:L5")).to_have_value("Individual assessment.")
    act("focus:A3")
    assert positions()==[1,2,4,6]
    act("file:A3:CL-015")
    doc=export(lambda:act("archiveDownload")).decode()
    assert all(s in doc for s in ["L1 · Shared marker","L6 · Shared marker","L2 · S1","L4 · S2"])
    assert all(s not in doc for s in ["B-01","Separate observation.","Individual assessment.","L3 · S3"])
    act("work:CL-004:A3")
    expect(q(".ledger")).to_contain_text("Sheet A, row 4")
    act("location");edit("label","Appendix");edit("where","A-10");act('apply')
    expect(q(".ledger")).to_contain_text("A-10")
    act("focus:B1")
    assert "A-10" not in q(".ledger").inner_text()
    expect(q(".ledger")).to_contain_text("Sheet B, row 2")
    act('plan');edit('node:B1','Archive section');act('actual')
    expect(q('.ledger')).to_contain_text('Archive section')
    go("day");act("work:CL-015:B1")
    assert not q("[data-confirm]").is_checked()
    q("[data-confirm]").check()
    expect(q(".side .count").first).to_contain_text("5 / 6")
    q("[data-confirm]").uncheck()
    assert [p["confirmed"] for p in gel()["parts"]]==["2026-12-15",""]
    go("day");act("next")
    expect(q("main")).to_contain_text("原计划 2026-12-15")
    act("work:CL-015:B1")
    q("[data-confirm]").check()
    saved=gel()
    assert saved["date"]=="2026-12-15"
    assert [p["confirmed"] for p in saved["parts"]]==["2026-12-15","2026-12-16"]
    go("brief");edit("follow","Review the archive notes.")
    txt=export(lambda:act("export")).decode()
    assert txt.count("Gel_01_demo.png")==1 and "Review the archive notes." in txt
    assert "Individual assessment." in txt and "Lane 2 (" not in txt and "Lane 6 (Marker)" in txt
    act("prev")
    txt=export(lambda:act("export")).decode()
    assert "Individual assessment." not in txt and "Review the archive notes." not in txt
    assert "Unconfirmed · Indigo" in txt and "Lane 2 (" in txt
    go("day");act("work:CL-015:A3")
    edit("note","中文草稿");go("day");assert q('main :invalid').count()==1
    edit("note","Group note.")
    # Attach an existing local PNG and make sure changing the view does not duplicate it.
    with p.expect_file_chooser() as fc:act("image")
    png=p.locator(".thumb img").screenshot()
    fc.value.set_files(dict(name="Sample.png",mimeType="image/png",buffer=png))
    act("apply")
    assert gel()["image"].startswith("data:image/png;base64,")
    act("focus:B1")
    expect(field("source")).to_have_value("Sample.png")
    assert sum(bool(j["image"]) for j in snapshot()["jobs"])==1
    if inline:
        state=p.evaluate("window.snapshot")
        assert 'Individual assessment' not in json.dumps(state) and state["privateContent"]["view"]["aid"]=="B1"
    for width in [320,390,736,1024]:
        p.set_viewport_size(dict(width=width,height=840))
        for view in ["work","day","files","brief"]:
            go(view)
            assert p.evaluate("document.body.scrollWidth")<=width,(width,view)
    assert not errors,errors
    p.close()
    print("PASS", "inline" if inline else "offline", "multi-marker / ownership / per-day / attachments / exports / widths")

with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
    out=Path(tmp)
    subprocess.run([sys.executable,source/"build.py",tmp],check=True)
    browser=pw.chromium.launch(executable_path=shutil.which("chromium"))
    test(browser,(out/"LabNote-Cloning-Notebook.html").read_text(encoding="utf-8"),False)
    host='<!DOCTYPE html><style>body{margin:0}html{color-scheme:dark}</style><script>window.openai={setWidgetState:async s=>window.snapshot=s}</script>'
    test(browser,host+(out/"hosted"/"labnote-cloning-notebook.html").read_text(encoding="utf-8"),True)
    browser.close()
