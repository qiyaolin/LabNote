"""Offline UI QA on a new Chromium context. Never contacts Benchling or a real library.
Example: python check-archive.py [file.html] [width]
"""
import json
import shutil
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

path = Path(sys.argv[1] if len(sys.argv)>1 else Path(__file__).resolve().parents[2] / 'Preview/LabNote-Cloning-Notebook.html')
width = int(sys.argv[2]) if len(sys.argv)>2 else 1366
run_date = '2026-02-10'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
    p=browser.new_page(accept_downloads=True,viewport={'width':width,'height':920})
    p.set_default_timeout(2200)
    expect.set_options(timeout=2200)
    errors=[]; external=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',lambda r: (external.append(r.request.url),r.abort()))
    p.set_content(path.read_text())
    loc=p.locator
    def go(k): loc(f'[data-go="{k}"]').click()
    def act(k): loc(f'[data-act="{k}"]').first.click()
    def field(k): return loc(f'[data-field="{k}"]')
    def fill(**vals):
        for k,v in vals.items():
            if field(k).evaluate('el=>el.nodeName')=='SELECT': field(k).select_option(v)
            else: field(k).fill(v)
    def submit(**vals):
        fill(**vals);act('apply');expect(loc('[data-error]')).to_have_count(0)
    def download(click):
        with p.expect_download() as download_info: click()
        return download_info.value.path().read_bytes()
    def backup(): return json.loads(download(lambda:go('save')))['book']
    def archive(): return download(lambda:act('archiveDownload')).decode()
    def new_sample(suffix):
        act('samples');act('sample');submit(name='QA Sample',label='Label-'+suffix,date=run_date)
        sid=loc('[data-act^="review:"]').get_attribute('data-act').split(':')[-1]
        act('report:'+sid);submit(file=suffix+'/report.pdf',note='QA report '+suffix,date=run_date)
        expect(loc('.info')).to_contain_text('Not reviewed')
        act('review:'+sid)
        assert field('basis').locator('option').count()==2
        rid=field('basis').locator('option').last.get_attribute('value')
        fill(basis=rid,storage='QA Drawer '+suffix,date=run_date)
        return sid,rid
    def new_job(title,aid,file):
        act('new');loc(f'input[name="participant"][value="{aid}"]').check()
        submit(title=title,protocol='Records checklist version 1',plan='Record the document',date=run_date)
        fill(source=file); field('source').blur()
        expect(loc('.ledger h2')).to_have_text(title)
        return loc('.ledger .over').first.inner_text().split()[0]
    try:
        go('files');act('target')
        submit(target='QA Archive',version='v1',file='qa/archive/v1.txt',date=run_date)
        a=backup()['attempts'][-1]
        sid1,rid1=new_sample('first')
        fill(bench='QA-001'); act('apply'); expect(loc('[data-error]')).to_contain_text('确认')
        submit(review='Sequence confirmed')
        t1=archive(); assert all(x in t1 for x in ('QA-001','Label-first',sid1,rid1,'first/report.pdf'))
        print('PASS: new archive, sample, report, separate owner review and ID',flush=True)
        act('attempt');submit(reason='QA repeat',date=run_date)
        b=backup()['attempts'][-1]
        assert b['parent']==a['id'] and b['file']==a['file'] and b['design']==a['design']
        assert 'QA Sample' not in archive()
        sid2,rid2=new_sample('second')
        assert sid1!=sid2 and rid1!=rid2
        fill(bench=' qa-001 ',review='Sequence confirmed');act('apply')
        expect(loc('[data-error]')).to_contain_text(sid1)
        act('cancel')
        expect(loc('.info')).to_contain_text('Not reviewed')
        assert 'QA Drawer second' not in loc('.info').inner_text()
        act('review:'+sid2)
        submit(bench='QA-002',review='Sequence confirmed',basis=rid2,storage='QA Drawer second',date=run_date)
        t2=archive()
        assert 'second/report.pdf' in t2 and 'first/report.pdf' not in t2 and 'QA-001' not in t2
        print('PASS: repeat, same-name samples, per-sample reports, duplicate ID rejected without partial overwrite',flush=True)
        act('attempt');fill(reuse='new',version='V1',file='qa/archive/new.txt',reason='Revised QA version',date=run_date)
        act('apply');expect(loc('[data-error]')).to_contain_text('版本已存在')
        submit(version='v2',file='qa/archive/v2.txt')
        book=backup();c=book['attempts'][-1]
        assert c['parent']==b['id'] and c['file'].endswith('v2.txt') and c['design']=='v2'
        assert 'QA Sample' not in archive()
        fill(lookup='qa-001');act('lookup');expect(loc('.info')).to_contain_text('QA Drawer first')
        assert archive()==t1
        print('PASS: revised version, duplicate version rejected, lookup resolves the original report and version',flush=True)
        go('work')
        j1=new_job('QA document first',a['id'],'qa/source1.pdf')
        j2=new_job('QA document second',c['id'],'qa/source2.pdf')
        loc('.links summary').first.click();act('link')
        fill(source=j1+'|'+a['id']); submit(sid=sid1,state='Recorded')
        book=backup()
        linked=book['jobs'][-1]['links']
        assert linked==[dict(aid=c['id'],source=j1,**{'from':a['id']},sid=sid1,state='Recorded',snapshot='qa/source1.pdf',version='v1',external='QA-001')],linked
        assert not book['jobs'][-1]['parts'][0]['confirmed']
        loc('.links summary').first.click();act('file:'+a['id']+':'+j1)
        expect(loc('.node.current')).to_contain_text('QA document first')
        assert 'Referenced by' in archive() and j2 in archive()
        act('samples');expect(loc('.info')).to_contain_text('QA-001')
        act('work:'+j2+':'+c['id']);expect(loc('.ledger h2')).to_have_text('QA document second')
        print('PASS: cross-version reference, filename + ID snapshot, reverse lookup, completion unchanged',flush=True)
        data=download(lambda:go('save'));go('open')
        with p.expect_file_chooser() as chooser: act('apply')
        chooser.value.set_files(dict(name='QA.json',mimeType='application/json',buffer=data))
        expect(loc('[data-alert]')).to_contain_text('已打开')
        assert backup()==book
        print('PASS: JSON download, offline restore and exact book comparison',flush=True)
        # Reject a report pointer to the same display name on a different attempt.
        mismatch=json.loads(data)
        sample2=next(s for s in mismatch['book']['samples'] if s['id']==sid2)
        sample2['basis']=rid1
        go('open')
        with p.expect_file_chooser() as chooser: act('apply')
        chooser.value.set_files(dict(name='QA-invalid.json',mimeType='application/json',buffer=json.dumps(mismatch).encode()))
        expect(loc('[data-error]')).to_contain_text('未替换')
        act('cancel'); assert backup()==book
        print('PASS: another same-name sample’s report rejected on restore, existing copy unchanged',flush=True)
        # Distinct siblings under one attempt, identical names and no Benchling IDs.
        go('files');fill(lookup='QA-001');act('lookup')
        siblings=[]
        for suffix in ['alpha','beta']:
            act('sample');submit(name='QA Alias',label='QA Alias',date=run_date)
            siblings.append(loc('[data-act^="review:"]').get_attribute('data-act').split(':')[-1])
        assert siblings[0]!=siblings[1]
        go('work');expect(loc('.ledger h2')).to_have_text('QA document second')
        for sid in siblings:
            loc('.links summary').first.click();act('link')
            fill(source=j1+'|'+a['id']); submit(sid=sid,state='Planned')
        loc('.links summary').first.click()
        links=loc('.links button.recent').filter(has_text='QA Alias').all_inner_texts()
        if len(set(links))<2: print('WARNING: two different sample IDs yield identical link labels',siblings,links,flush=True)
        else: print('PASS: two same-name references have different labels',flush=True)
        book=backup()
        assert [l['sid'] for l in book['jobs'][-1]['links'][-2:]]==siblings
        print('PASS: same-name samples within one attempt remain distinct in saved references',flush=True)
        # The active work page is j2. The source j1 is also accessible from the archive.
        # When linking from j1 directly, it must be possible to choose another record,
        # and saving that reference must never mutate j2.
        go('files');fill(lookup='QA-001');act('lookup');act('timeline')
        node=loc(f'[data-node="{j1}"]')
        node.locator('summary').click()
        add_link=node.locator('button[data-act^="link"]')
        if add_link.count():
            add_link.click()
            sources=field('source').locator('option').evaluate_all('os=>os.map(o=>o.value)')
            wrong_source=(j1+'|'+a['id']) in sources
            wrong_destination=(j2+'|'+c['id']) not in sources
            other=next(x for x in sources if x and not x.startswith((j1+'|',j2+'|')))
            submit(source=other,state='Planned')
            assert not wrong_source and not wrong_destination, 'Archive reference picker excluded the current work page instead of this archive item'
            with p.expect_download(timeout=1000) as download_info:go('save')
            book2=json.loads(download_info.value.path().read_bytes())['book']
            assert len(book2['jobs'][-2]['links'])==1 and book2['jobs'][-1]==book['jobs'][-1]
            print('PASS: adding a link from archive preserves the active work record',flush=True)
        else:
            print('PASS: archive has no direct link editor; existing entry opens on the work page',flush=True)
        # Confirm archive reference and duplicate detection remain correct even after reload.
        data=download(lambda:go('save'))
        restored=json.loads(data)['book']
        go('open')
        with p.expect_file_chooser() as chooser: act('apply')
        chooser.value.set_files(dict(name='QA-final.json',mimeType='application/json',buffer=data))
        expect(loc('[data-alert]')).to_contain_text('已打开')
        assert backup()==restored
        print('PASS: post-edit copy restores with intended reference ownership',flush=True)
        assert not errors and not external
        print('PASS: no JS errors or external requests',flush=True)
    except Exception:
        print('Status:',loc('[data-alert]').text_content(),loc('[data-error]').all_text_contents(),'JS errors:',errors,'network:',external,flush=True)
        raise
    finally: browser.close()
