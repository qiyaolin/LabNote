"""Offline regression checks. Requires Playwright and a Chromium installation."""
import base64
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright, expect


def run(page, folder, inline):
    root = Path(folder)
    issues = []
    page.on('pageerror', lambda e: issues.append(str(e)))
    page.on('request', lambda request: issues.append(request.url))
    page.set_default_timeout(4000)
    if inline:
        html = ('<!doctype html><style>body{margin:0}html{color-scheme:light dark}</style>'
                '<script>window.openai={setWidgetState:async s=>window.snapshot=s}</script>'
                + (root/'labnote-gel-review.html').read_text())
    else:
        html = (root/'LabNote-Gel-Record.html').read_text()
    page.set_content(html)
    q = page.locator

    def click(key):
        q('[data-g="'+key+'"]').first.click()

    def download(key):
        try:
            with page.expect_download() as item:
                click(key)
        except Exception:
            print('Download failed',key,q('[data-msg]').text_content(),issues)
            raise
        return Path(item.value.path()).read_bytes()

    def save():
        return json.loads(download('save'))

    def open_data(selector, obj):
        q('[data-'+selector+']').set_input_files(
            {'name':'test.json','mimeType':'application/json','buffer':json.dumps(obj).encode()})

    def fit():
        for width in (320, 390, 736, 1024):
            page.set_viewport_size({'width':width,'height':850})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            assert not page.evaluate("""Array.from(document.querySelectorAll(
              '[data-inspector], .gl-paper, .gl-ledger, .gl-rows, .gl-citation, .gl-pane'
            )).some(x=>x.scrollWidth-x.clientWidth>2)"""), width

    def point(x,y):
        canvas=q('canvas')
        rect=canvas.bounding_box()
        canvas.click(position={'x':rect['width']*x,'y':rect['height']*y})

    fit()
    base = save()
    assert base['annotations']['groups']==[[],[]]
    label=q('canvas').get_attribute('aria-label')
    assert all(s in label for s in ['Coral v2','Indigo v1','Marker','L3','A-02'])
    assert 'Ref. A' not in label and 'Ref. B' not in label
    expect(q('[data-inspector]')).to_contain_text('预期图谱未提供')
    point(.69,.04)
    expect(q('.gl-reference h3')).to_have_text('Indigo v1')
    point(.30,.15)
    expect(q('[data-which]')).to_have_value('1')
    click('tab:expect')
    click('add')
    q('[data-mark="0"]').fill('Shared note')
    assert 'Shared note' not in q('canvas').get_attribute('aria-label')
    expect(q('[data-unplaced]')).to_be_visible()
    point(.55,.48)
    expect(q('[data-unplaced]')).not_to_be_visible()
    assert 'Shared note' in q('canvas').get_attribute('aria-label')
    assert base['version']==3
    assert base['annotations']['links']==['EP-01@r2','EP-02@r1']
    click('record:1')
    fit()
    q('[data-note=observation]').fill('Note for a single row.')
    q('[data-note=judgment]').fill('Personal note, revision 2.')
    q('[data-note=report]').fill('reserved_file.pdf')
    click('record:2')
    expect(q('[data-note=judgment]')).to_have_value('')
    expect(q('[data-note=report]')).to_have_value('')
    expect(q('[data-note=observation]')).to_have_value('Image clear.')
    click('toRef')
    click('detach')
    click('mode:group')
    click('library')
    fit()
    click('revise')
    fit()
    q('[data-detail=version]').fill('r2')
    click('commitRef')
    expect(q('[data-validation]')).to_contain_text('已存在')
    # A real attachment must be selected, never synthesized from the image.
    # A neutral, locally generated placeholder is sufficient for the IO test.
    encoded=page.evaluate('document.createElement("canvas").toDataURL()')
    img=base64.b64decode(encoded.split(',',1)[1])
    q('[data-attachment]').set_input_files({'name':'reference.png','mimeType':'image/png','buffer':img})
    expect(q('.gl-attach-form img')).to_be_visible()
    q('[data-detail=version]').fill('r3')
    q('[data-detail=file]').fill('new <draft> & reference.pdf')
    q('[data-detail=text]').fill('Revised archived caption.')
    click('commitRef')
    assert save()['annotations']['links'][0]=='EP-01@r2'
    click('useRef')
    d = save()['annotations']
    assert d['links']==['EP-01@r3','EP-02@r1']
    assert d['sources'][-1]['image']=={'name':'reference.png','data':encoded}
    assert download('originalRef')==img
    expect(q('.gl-excerpt')).to_contain_text('Revised archived caption.')
    expect(q('.gl-attachment img')).to_be_visible()
    assert d['lanes'][2]['own']==d['layouts'][0][0]['marks']
    assert d['lanes'][2]['ref']=='EP-01@r2'
    assert d['lanes'][2]['own'][0]['text']=='Shared note' and not d['groups'][0]
    assert d['sources'][1]==base['annotations']['sources'][1]
    click('record:1')
    expect(q('[data-note=observation]')).to_have_value('Note for a single row.')
    expect(q('[data-note=judgment]')).to_have_value('')
    expect(q('[data-note=report]')).to_have_value('reserved_file.pdf')
    expect(q('details.gl-history').filter(has_text='其他版本的判断')).to_contain_text('Personal note, revision 2.')
    q('[data-note=judgment]').fill('Independent note.')
    click('image:plain')
    expect(q('canvas')).to_have_attribute('aria-label','整胶原图')
    q('[data-note=observation]').fill('Original image note.')
    click('tab:expect')
    click('library')
    refs=json.loads(download('exportRefs'))
    assert set(refs)=={'format','version','sources'} and 'reserved_file' not in json.dumps(refs)
    assert len(refs['sources'])==1 and refs['sources'][0]['version']=='r3'
    q('[data-browse]').select_option('1')
    click('useRef')
    expect(q('[data-mark="0"]')).to_have_value('Shared note')
    click('record:1')
    expect(q('[data-note=judgment]')).to_have_value('Personal note, revision 2.')
    q('details.gl-history.gl-sect summary').click()
    expect(q('[data-g=sendRow]')).to_be_disabled()
    q('[data-transfer]').select_option('0')
    expect(q('[data-before]')).to_contain_text('Image clear.')
    click('sendRow')
    expect(q('[data-row="0"] [data-key=obs]')).to_have_value('Original image note.')
    expect(q('[data-row="1"] [data-key=obs]')).to_have_value('Image clear.')
    expect(q('[data-tick="1"]')).not_to_be_checked()
    expect(q('.ws-receipt')).to_contain_text('EP-01@r2')
    q('nav [data-view=brief]').click()
    expect(q('.ws-report')).to_contain_text('Personal note, revision 2.')
    q('nav [data-view=gel]').click()
    snap=save()
    assert snap['original']==base['original']
    open_data('project',snap)
    expect(q('[data-inspector] h2')).to_have_text('Expected pattern')
    assert save()==snap
    notes=download('notes').decode()
    for text in ('Original image note.', 'Personal note, revision 2.', 'Independent note.', 'reserved_file.pdf','EP-01@r2','EP-01@r3'):
        assert text in notes
    v2=json.loads(json.dumps(base))
    v2['version']=2
    v2['annotations']['groups'][0]=[dict(text='Ref. A',tip=.5,y=.5,dx=.5)]
    v2['annotations']['sources'][1]['text']='File legend'
    open_data('project',v2)
    expect(q('.gl-facts')).to_contain_text('File legend')
    assert 'Ref. A' not in q('canvas').get_attribute('aria-label')
    assert not save()['annotations']['lanes'][0]['marker']
    old=json.loads(json.dumps(base))
    old['version']=1
    old['annotations']['source']='Old source · no linked version'
    open_data('project',old)
    expect(q('[data-inspector]')).to_contain_text('Old source')
    migrated=save()
    assert not migrated['annotations']['sources']
    assert migrated['annotations']['links']==[None,None]
    assert not migrated['annotations']['lanes'][1]['observation']
    assert migrated['annotations']['groups']==old['annotations']['groups']
    click('library')
    open_data('refs-file',refs)
    expect(q('[data-msg]')).to_contain_text('新增 1')
    open_data('refs-file',refs)
    expect(q('[data-msg]')).to_contain_text('新增 0')
    d=save()
    refs['sources'][0]['file']='conflict'
    open_data('refs-file',refs)
    expect(q('[data-msg]')).to_contain_text('内容冲突')
    assert save()==d
    for change in ('missing','version','duplicate','invalid-image'):
        broken=json.loads(json.dumps(snap))
        if change=='invalid-image': broken['annotations']['sources'][0]['image']={'name':'bad.png','data':'https://invalid.example/image.png'}
        if change=='missing': broken['annotations']['links'][0]='Missing@1'
        if change=='version': broken['version']=77
        if change=='duplicate': broken['annotations']['sources'].append(broken['annotations']['sources'][0])
        open_data('project',broken)
        expect(q('[data-msg]')).to_have_attribute('data-error','true')
        assert save()==d
    # A replacement image must not inherit any labeled positions or manual decisions.
    # Use the built-in dummy PNG, without loading any external files.
    picture=base64.b64decode(base['original']['data'].split(',',1)[1])
    q('[data-image]').set_input_files({'name':'new.png','mimeType':'image/png','buffer':picture})
    expect(q('[data-nameplate]')).to_have_text('new.png')
    fresh=save()
    assert base64.b64decode(fresh['original']['data'].split(',',1)[1])==picture
    m=fresh['annotations']
    assert len(m['sources'])==1 and m['links']==[None] and m['groups']==[[]]
    assert all(not x['observation'] and not x['reviews'] and x['group']==-1 for x in m['lanes'])
    assert not m['recordId'] and not m['recordDate']
    q('[data-context=recordId]').fill('FILE-013')
    q('[data-context=recordDate]').fill('2026-12-06')
    q('[data-member="0"]').select_option('marker')
    click('tab:ruler')
    q('[data-marker="0"]').fill('Marker - archive 3')
    click('tab:lanes')
    q('[data-member="1"]').select_option('0')
    click('tab:expect')
    click('library')
    click('useRef')
    click('add')
    q('[data-mark="0"]').fill('Custom label')
    expect(q('[data-unplaced]')).to_be_visible()
    point(.5,.6)
    click('record:1')
    q('[data-note=observation]').fill('New private observation')
    fresh=save()
    assert fresh['annotations']['links']==['EP-01@r3']
    assert fresh['annotations']['sources']==m['sources']
    assert download('download')==picture
    svg=download('vector')
    for text in ['Marker - archive 3','Revised archived caption.','FILE-013','new.png','Custom label']:
        assert text.encode() in svg
    assert b'New private observation' not in svg
    assert download('export').startswith(b'\x89PNG')
    sheet=download('reportFile').decode('utf-8')
    assert '<script' not in sheet and '<draft>' not in sheet
    report=page.context.browser.new_page()
    report.on('request',lambda req:issues.append(req.url))
    report.set_content(sheet)
    expect(report.locator('article img')).to_have_count(1)
    expect(report.locator('article')).to_contain_text('reference.png')
    expect(report.locator('body')).to_contain_text('New private observation')
    expect(report.locator('body')).to_contain_text('Marker - archive 3')
    assert report.locator('img').evaluate('(x)=>x.naturalWidth>0')
    assert report.locator('svg image').count()==1
    report.close()
    open_data('project',fresh)
    expect(q('[data-mark="0"]')).to_have_value('Custom label')
    assert save()==fresh
    if inline:
        page.wait_for_timeout(300)
        snapshot=page.evaluate('JSON.stringify(window.snapshot)')
        assert not any(w in snapshot for w in ['base64,','reserved_file.pdf','Revised archived caption.','Original image note.','Personal note, revision 2.','New private observation','new.png'])
    assert not issues, issues
    print('PASS', 'inline' if inline else 'offline')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as api:
        subprocess.run([sys.executable, str(Path(__file__).with_name('build-gel.py')),tmp],check=True)
        browser=api.chromium.launch(executable_path=shutil.which('chromium'))
        for inline in [False,True]:
            page=browser.new_page(accept_downloads=True,color_scheme='dark' if inline else 'light')
            run(page,tmp,inline)
            page.close()
        browser.close()
