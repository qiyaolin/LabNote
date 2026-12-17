"""Offline document checks using fictional records. Requires Chromium and Playwright."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
import shutil
from playwright.sync_api import sync_playwright,expect

src=Path(__file__).resolve().parent
def inspect(browser,path,width):
    p=browser.new_page(viewport={'width':width,'height':760},accept_downloads=True,has_touch=width<500,is_mobile=width<500)
    p.set_default_timeout(3000)
    errors=[]
    p.on("pageerror",lambda ex:errors.append(str(ex)))
    p.route("**/*",lambda r:(errors.append(r.request.url),r.abort()))
    p.set_content(path.read_text())
    q=p.locator
    def click(name):q(f'[data-act="{name}"]:visible').first.click()
    def nav(k):q(f'[data-go="{k}"]').click()
    def field(k):return q(f'[data-field="{k}"]')
    def text(k,v):field(k).fill(v);field(k).blur()
    def apply():click('apply');expect(q('[data-error]')).to_have_count(0)
    def fetch(click):
        with p.expect_download() as d: click()
        return d.value.path().read_bytes()
    def snapshot():return json.loads(fetch(lambda:nav('save')))
    def check_comparison(extra=0):
        # Labels and row numbers can repeat. Verify the complete addresses, not only the row count.
        expected=['CL-004:A3:D1','CL-004:A3:D2','CL-004:B1:D3']
        expected += [f'CL-018:B1:D{i}' for i in range(1,extra+1)]
        rows=q('button.compare-line')
        actions=rows.evaluate_all('rows=>rows.map(row=>row.dataset.act)')
        assert sorted(actions)==sorted('entry:'+address for address in expected),actions
        for value in ('Only one record was corrected.', 'Label 2', 'N-20'):
            match=rows.filter(has_text=value)
            expect(match).to_have_count(1)
            expect(match).to_have_attribute('data-act','entry:CL-004:A3:D2')
        expect(rows.filter(has_text='N-14 / 05')).to_have_count(0)
        if extra:
            expect(rows.filter(has_text='Shared name')).to_have_count(extra)
            expect(rows.filter(has_text='Editor 2')).to_have_count(1)
            expect(rows.filter(has_text='Editor 2')).to_have_attribute('data-act','entry:CL-018:B1:D1')
    def restore(data):
        nav('open')
        with p.expect_file_chooser() as f:click('apply')
        f.value.set_files({'name':'qa.cloning.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
    def job(book,key):return next(j for j in book['jobs'] if j['id']==key)
    def fit():assert p.evaluate("document.body.scrollWidth")<=width
    fit()
    assert q('.item-table button').count()==3
    click('selectrow:A3:D2');text('content:D2','Only one record was corrected.')
    text('ex0:D2','N-20');text('raw:D2','Label 2')
    click('jump:CL-006:A3:D1')
    assert q('.citation').count()==3
    assert q('.citation .wait').count()==1
    q('.citation summary').nth(1).click()
    expect(q('.citation').nth(1)).to_contain_text('N-14 / 05')
    click('backentry')
    expect(field('ex0:D2')).to_have_value('N-20')
    click('focus:B1');assert q('.item-table button').count()==1
    assert 'Only one record' not in q('main').inner_text()
    click('compare');fit()
    check_comparison()
    click('copyfields')
    expect(field('layout')).to_have_value('CL-004')
    assert q('[name="participant"]:checked').count()==0
    q('[name="participant"][value="B1"]').check()
    text('title','Independent register');apply()
    assert q('.item-table').count()==0
    click('location');text('label','Shared name');apply()
    expect(field('ex0:D1')).to_have_value('')
    click('column');text('column','Reviewer');apply()
    text('ex1:D1','Editor 2')
    for _ in range(3):
        click('location');text('label','Shared name');apply()
    assert q('.item-table button').count()==4
    click('cite:D4')
    for key in ['CL-004|A3|D1','CL-004|A3|D2','CL-018|B1|D1']:
        q(f'[name="cite-row"][value="{key}"]').check()
    apply()
    assert q('.citation').count()==3
    click('cite:D4');q('[name="cite-row"][value="CL-004|A3|D1"]').check();click('apply')
    expect(q('[data-error]')).to_contain_text('已引用');click('cancel')
    click('cite:D4');field('relationship').select_option('Planned')
    q('[name="cite-row"][value="CL-004|A3|D1"]').check();apply()
    bk=snapshot()
    j=job(bk['book'],'CL-018')
    assert len(j['citations'])==4 and j['columns']==['Notebook ID','Reviewer']
    assert j['parts'][0]['confirmed']=='' and all(not r['note'] for r in j['parts'][0]['locations'])
    assert job(bk['book'],'CL-004')['columns']==['Notebook ID']
    assert job(bk['book'],'CL-004')['parts'][1]['confirmed']=='2026-12-11'
    click('compare');check_comparison(extra=4)
    click('scope:all');check_comparison(extra=4)
    click('scope:day');check_comparison(extra=4)
    click('entry:CL-018:B1:D4')
    click('file:B1:CL-018')
    archive=fetch(lambda:click('archiveDownload')).decode()
    assert 'CL-004 / A3 / D2' in archive and 'N-20' in archive and 'Editor 2' in archive
    nav('brief');brief=fetch(lambda:click('export')).decode()
    assert 'Planned reference' in brief and 'Label 2' in brief
    restore(bk);expect(q('[data-alert]')).to_contain_text('已打开')
    assert snapshot()['book']==bk['book']
    click('compare');check_comparison(extra=4)
    click('entry:CL-004:A3:D2')
    expect(field('ex0:D2')).to_have_value('N-20')
    click('jump:CL-006:A3:D1')
    historic=q('.citation').filter(has_text='N-14 / 05')
    expect(historic).to_have_count(1)
    historic.locator('summary').click()
    expect(historic).not_to_contain_text('N-20')
    # Unknown row and crossed ownership must not overwrite the current copy.
    job(bk['book'],'CL-018')['citations'][1]['from']='B1'
    restore(bk);expect(q('[data-error]')).not_to_be_empty();click('cancel')
    assert job(snapshot()['book'],'CL-018')['citations'][1]['from']=='A3'
    click('new');field('kind').select_option('custom')
    text('customName','Archive notes');text('title','No fixed shape')
    q('[name="participant"][value="C2"]').check();apply()
    click('location');text('label','Entry');apply()
    assert q('.citation').count()==0
    fit();assert not errors,errors
    print('PASS',width,'rows, receipts, custom categories, independent layouts, citations, snapshots, exports, rejected wrong ID')
    p.close()

with tempfile.TemporaryDirectory() as folder,sync_playwright() as pw:
    subprocess.run([sys.executable,src/'build.py',folder],check=True)
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
    for w in [1024,390]:inspect(browser,Path(folder)/'LabNote-Cloning-Notebook.html',w)
    browser.close()
