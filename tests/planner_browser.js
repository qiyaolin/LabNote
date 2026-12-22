'use strict';
// Run with Node + Playwright. Each run serves only a new temporary demo notebook.
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

const runner = `
import sys, tempfile, threading
from pathlib import Path
from planner_demo import serve
with tempfile.TemporaryDirectory() as folder:
    with serve(Path(folder).resolve() / "Planner browser tests", 0) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        print("http://127.0.0.1:"+str(server.server_port)+"/",flush=True)
        try:
            sys.stdin.readline()
        finally:
            server.shutdown()
            thread.join()
`;

async function test(browser,url) {
  const errors=[];
  const p=await browser.newPage({viewport:{width:1360,height:880}});
  p.setDefaultTimeout(4000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  const el=s=>p.locator(s);
  const act=k=>el('[data-act="'+k+'"]').first().click();
  const nav=k=>el('nav [data-go="'+k+'"]').click();
  const field=(k,i=0)=>el('[data-field="'+k+'"]').nth(i);
  async function waitFor(s){await el(s).first().waitFor();}
  async function saved(){
    await p.waitForFunction(()=>document.querySelector('[data-act=apply]')?.disabled);
  }
  async function widths() {
    for(const width of [320,390,768,1024,1360]){
      await p.setViewportSize({width,height:880});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),p.url()+' overflows '+width);
    }
  }
  try{
    await p.goto(url+'/#new?2026-12-15');
    await field('title').waitFor();
    assert.equal(await field('title').inputValue(),'');
    await field('title').fill('Shared readings');
    for(let i=0;i<3;i++){
      if(i)await act('add-subject');
      const id='ABC'[i];
      await field('name',i).fill('Plasmid '+id);
      await field('source',i).fill('Card '+id);
    }
    await field('repeat',2).check();
    await widths();
    if(process.argv[2]){
      await p.evaluate(()=>window.scrollTo(0,0));
      await p.screenshot({path:process.argv[2],fullPage:true});
    }
    await act('save');
    await p.waitForURL(/#edit\//);
    await p.reload();
    assert.equal(await field('name',2).inputValue(),'Plasmid C');
    assert.ok(await field('repeat',2).isChecked());
    await act('publish');
    await el('#proceed').click();
    await waitFor('[data-field=move]');
    await widths();
    await nav('today');
    await waitFor('.listrow');
    await widths();
    await el('.listrow button').click();
    await field('value').waitFor();
    assert.equal(await field('value',2).inputValue(),'');
    await field('value',0).fill('24.80');
    await field('value',1).fill('31.20');
    await field('done',0).check();
    await act('apply');
    await saved();
    await widths();
    await p.reload();
    assert.ok(await field('done',0).isChecked());
    assert.equal(await field('value',1).inputValue(),'31.20');
    assert.equal(await el('progress').nth(1).getAttribute('value'),'0');
    await field('done',1).check();
    await act('apply');
    await saved();
    await el('.seg [data-go^="plan/"]').click();
    await field('move').fill('2026-12-16');
    await act('apply');
    await saved();
    await el('.seg [data-go^="original/"]').click();
    await waitFor('.blank');
    assert.equal(await el('.blank').count(),3);
    assert.doesNotMatch(await el('.sheet').innerText(),/31\.20|12-16/);
    await nav('brief');
    await waitFor('.paper');
    assert.match(await el('.paper').innerText(),/31\.20 ng\/µL/);
    await widths();
    await act('stage');
    await waitFor('[data-act=approve]');
    await act('approve');
    await waitFor('.archive');
    await widths();
    await p.reload();
    await waitFor('.archive');
    assert.match(await el('.paper').innerText(),/originally 2026-12-15, now 2026-12-16/);
    await nav('today');
    await act('next');
    await waitFor('.listrow');
    assert.match(await el('.listrow').innerText(),/Plasmid C/);
    await el('.listrow button').click();
    await field('value').waitFor();
    assert.equal(await el('[data-field=value]').count(),1);
    await nav('plans');
    await act('reuse');
    await field('name').waitFor();
    assert.equal(await field('name').inputValue(),'');
    assert.equal(await field('row-day').inputValue(),'');
    await el('#template').selectOption('review');
    await act('add-item');
    await widths();
    for(const box of await el('[data-batch]').all())await box.check();
    await el('#batch-day').fill('2026-12-17');
    await act('batch');
    for(const input of await el('[data-field=row-day]').all())assert.equal(await input.inputValue(),'2026-12-17');
    assert.deepEqual(errors,[]);
    console.log('Planner passed · draft, publish, dates, execution, archive, reuse & 5 widths');
  }catch(e){
    console.error(errors, p.url(), (await p.locator('body').innerText()).slice(-950));
    throw e;
  }
}

async function testCloning(browser,url) {
  const p=await browser.newPage({viewport:{width:1360,height:900}});
  p.setDefaultTimeout(5000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  const el=s=>p.locator(s);
  const act=k=>el('[data-act="'+k+'"]').first().click();
  const field=(k,i=0)=>el('[data-field="'+k+'"]').nth(i);
  const nav=k=>el('nav [data-go="'+k+'"]').click();
  async function widths(){
    for(const width of [320,390,768,1024,1360]){
      await p.setViewportSize({width,height:900});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),p.url()+' overflows '+width);
    }
  }
  try{
    await p.goto(url+'/#plans?2026-12-23');
    await el('[data-go=cloning]').click();
    await act('cloning-sample');
    await field('design-file',2).waitFor();
    assert.equal(await field('design-file',2).inputValue(),'');
    assert.equal(await el('.sheet').count(),0);
    await widths();
    await p.mouse.move(0,0);
    if(process.argv[4])await p.screenshot({path:process.argv[4],fullPage:true});
    await el('[data-act="find-design"]').nth(2).click();
    assert.ok(await field('design-file',2).evaluate(input=>input===document.activeElement));
    await field('name',1).fill('Plasmid B · renamed');
    assert.equal(await field('design-file',1).inputValue(),'Atlas/B/Design.dna');
    await act('save');
    await p.waitForURL(/#edit\//);
    const edit=p.url();
    await p.reload();
    assert.equal(await field('design-label',1).inputValue(),'v2');
    await nav('today');
    await el('.datebar').waitFor();
    assert.doesNotMatch(await el('main').innerText(),/Plasmid B · renamed/);
    await nav('library');
    await el('[data-go=protocol]').click();
    await field('title').fill('Atlas · File references');
    await field('item-title').fill('Review source records');
    await act('publish-protocol');
    await el('#proceed').click();
    await el('[data-act=use]').first().waitFor();
    await nav('plans');
    await el('[data-go^="edit/"]').first().click();
    await p.waitForURL(edit);
    await el('#cloning-protocol').selectOption({index:1});
    await act('attach-protocol');
    assert.equal(await el('.sheet [data-sub]').count(),3);
    for(const d of await el('[data-field=row-day]').all())assert.equal(await d.inputValue(),'');
    await field('design-file',2).fill('C:/Demo/Original.dna');
    await field('all-day').fill('2026-12-23');
    await widths();
    await act('save');
    await p.waitForFunction(()=>document.querySelector('#draft-status')?.textContent==='已保存草稿');
    await p.reload();
    await el('.sheet').first().waitFor();
    assert.match(await el('aside').innerText(),/File references · v1/);
    await act('publish');
    await el('#proceed').click();
    await p.waitForURL(/#plan\//);
    await el('.workrow[data-sub]').first().waitFor();
    const original=await el('.design-summary').innerText();
    await nav('brief');
    await el('.paper').waitFor();
    assert.match(await el('.paper').innerText(),/Plasmid B · renamed \(design v2\)/);
    assert.doesNotMatch(await el('.paper').innerText(),/\.dna/);
    await el('details summary').last().click();
    assert.match(await el('details[open]').innerText(),/Atlas\/B\/Design.dna/);
    await nav('plans');
    await act('reuse');
    assert.equal(await field('design-file').inputValue(),'');
    assert.equal(await field('name').inputValue(),'');
    await el('#existing-design').selectOption({index:1});
    await act('use-design');
    assert.equal(await field('name').inputValue(),'Plasmid A');
    assert.equal(await field('design-file').inputValue(),'Atlas/A/Design.dna');
    assert.ok(!await field('design-file').isEditable());
    await act('new-design');
    assert.equal(await field('design-file').inputValue(),'');
    await field('title').fill('New document');
    await field('design-file').fill('S:/Revised.dna');
    await act('save');
    await p.waitForURL(/#edit\//);
    await nav('plans');
    await el('[data-go^="plan/"]').first().click();
    assert.equal(await el('.design-summary').innerText(),original);
    // Use a different number of objects and no data from the sample document.
    await nav('library');
    await el('[data-go=protocol]').click();
    await field('title').fill('Document review');
    await field('item-title').fill('Original record');
    await field('auto').uncheck();
    await el('#template').selectOption('check');
    for(const title of ['Index','Reviewer notes','Summary','Independent record']){
      await act('add-item');
      await el('[data-field=item-title]').last().fill(title);
    }
    await field('link',0).selectOption({index:1});
    await field('link',1).selectOption({index:1});
    await field('link',2).selectOption({index:2});
    await act('publish-protocol');
    await el('#proceed').click();
    await el('[data-go=cloning]').click();
    await field('name').fill('Document A');
    await act('add-subject');
    await field('name',1).fill('Document B');
    await el('#cloning-protocol').selectOption({index:1});
    const choices=el('[data-pick]');
    assert.equal(await choices.count(),5);
    assert.equal(await el('[data-pick]:checked').count(),5);
    await act('pick-none');
    assert.ok(!await el('[data-act=attach-protocol]').isEnabled());
    await choices.nth(2).check();
    await choices.nth(3).check();
    assert.equal(await el('[data-pick]:checked').count(),4);
    assert.equal(await el('[data-pick]:disabled').count(),2);
    await widths();
    await p.mouse.move(0,0);
    if(process.argv[5])await p.screenshot({path:process.argv[5],fullPage:true});
    await act('attach-protocol');
    assert.equal(await el('.sheet').count(),4);
    assert.equal(await el('[data-field=include]:checked').count(),0);
    await field('include',1).check();
    assert.equal(await el('[data-field=include]:checked').count(),4);
    await field('item-title').fill('My source');
    await field('row-day').fill('2026-12-28');
    await el('#cloning-protocol').selectOption({index:2});
    assert.equal(await el('[data-pick]:checked').count(),0);
    await choices.first().check();
    await act('attach-protocol');
    await act('add-subject');
    await field('name',2).fill('Document C');
    await act('add-subject');
    await field('name',3).fill('Document D');
    assert.equal(await el('[data-field=include]:checked').count(),8);
    assert.equal(await field('row-day').inputValue(),'2026-12-28');
    assert.equal(await el('[data-field=row-day]').last().inputValue(),'');
    await act('save');
    await p.waitForURL(/#edit\//);
    await p.reload();
    await el('.origin').first().waitFor();
    assert.equal(await el('.sheet').count(),5);
    assert.equal(await field('item-title').inputValue(),'My source');
    assert.equal(await el('[data-field=include]:checked').count(),8);
    assert.match(await el('.origin').first().innerText(),/Document review v1.*Original record/);
    assert.match(await el('.origin').last().innerText(),/File references v1/);
    assert.doesNotMatch(await el('aside').innerText(),/Independent record|Plasmid A|Atlas\/A/);
    await widths();
    await nav('plans');
    await act('reuse');
    assert.equal(await field('item-title').inputValue(),'Original record');
    assert.equal(await field('name').inputValue(),'');
    assert.equal(await el('[data-field=include]:checked').count(),1);
    assert.equal(await el('[data-field=row-day]').first().inputValue(),'');
    await nav('library');
    await el('#proceed').click();
    await act('use-cloning');
    assert.equal(await el('[data-pick]:checked').count(),5);
    assert.equal(await el('.sheet').count(),0);
    await act('attach-protocol');
    assert.equal(await el('.sheet').count(),5);
    assert.equal(await field('item-title').inputValue(),'Original record');
    assert.equal(await el('[data-field=include]:checked').count(),1);
    assert.deepEqual(errors,[]);
    console.log('Cloning passed · design identities, composition, nested references, manual scope, versioned sources, 5 widths');
  }catch(e){
    console.error(errors,p.url(),(await el('body').innerText()).slice(-1100));
    throw e;
  }
}

async function testPlate(browser,url) {
  const p=await browser.newPage({viewport:{width:1360,height:900}});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  const el=s=>p.locator(s);
  const act=k=>el('[data-act="'+k+'"]').first().click();
  const field=(k,i=0)=>el('[data-field="'+k+'"]').nth(i);
  const nav=k=>el('nav [data-go="'+k+'"]').click();
  const ready=async()=>p.waitForFunction(()=>document.querySelector('[data-act=apply]')?.disabled);
  async function widths() {
    for(const width of [320,390,768,1024,1360]){
      await p.setViewportSize({width,height:900});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),p.url()+' overflows '+width);
    }
  }
  try{
    await p.goto(url+'/#library?2026-12-21');
    await el('[data-go=plate-protocol]').click();
    await field('title').fill('Image records');
    await el('#template').selectOption('review');
    await act('add-item');
    await field('link').selectOption({index:1});
    await field('notes',1).fill('Review {subjects}');
    await widths();
    await act('publish-protocol');
    await el('#proceed').click();
    await act('use');
    await field('plate').fill('PL-02');
    assert.equal(await el('[data-well]').count(),96);
    for(const w of ['B03','C05','B04','C05'])await el(`[data-well=${w}]`).click();
    assert.equal(await el('[data-field=row-day]').count(),4);
    await el('.aliases summary').click();
    await field('alias').fill('B-left');
    await field('source').fill('original.tif');
    await field('all-day',1).fill('2026-12-22');
    assert.match(await el('aside').innerText(),/Review PL-02 \/ B03 · B-left/);
    await widths();
    if(process.argv[3]){
      await p.evaluate(()=>window.scrollTo(0,0));
      await p.screenshot({path:process.argv[3],fullPage:true});
    }
    await act('save');
    await p.waitForURL(/#edit\//);
    await p.reload();
    assert.equal(await el('[data-well][aria-pressed=true]').count(),2);
    await nav('library');
    await el('[data-go^="protocol/"]').first().click();
    await field('title').fill('Updated image records');
    await act('publish-protocol');
    await el('#proceed').click();
    await el('[data-version="2"]').waitFor();
    await nav('plans');
    await el('[data-go^="edit/"]').first().click();
    assert.match(await el('aside').innerText(),/Image records · v1/);
    await act('publish');
    await el('#proceed').click();
    await el('[data-field=move]').first().waitFor();
    await nav('today');
    await el('.listrow button').first().click();
    await el('[data-well=B03]').click();
    assert.ok(await field('done',0).isChecked());
    assert.equal(await el('[data-well]').count(),2);
    await field('value',0).fill('Acquired');
    await act('apply');
    await ready();
    assert.equal(await el('progress').first().getAttribute('value'),'1');
    assert.equal(await el('progress').first().getAttribute('max'),'2');
    assert.equal(await el('progress').last().getAttribute('value'),'0');
    await widths();
    await nav('today');
    await act('next');
    await el('.listrow button').first().click();
    await el('.linked').first().waitFor();
    assert.match(await el('.linked').first().innerText(),/Acquired/);
    assert.equal(await field('value').inputValue(),'');
    assert.ok(!await field('done').isChecked());
    await nav('brief');
    await el('.paper').waitFor();
    assert.match(await el('.paper').innerText(),/Acquired/);
    assert.doesNotMatch(await el('.paper').innerText(),/C05|Updated image records|{subjects}/);
    assert.deepEqual(errors,[]);
    console.log('Plate passed · 96 wells, selected subset, linked rows, independent confirmation, pinned versions & 5 widths');
  }catch(e){
    console.error(errors, p.url(), (await p.locator('body').innerText()).slice(-950));
    throw e;
  }
}

async function testKnownReferences(browser,url) {
  const p=await browser.newPage({viewport:{width:1360,height:880}});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const el=s=>p.locator(s);
  const act=k=>el('[data-act="'+k+'"]').first().click();
  const field=(k,i=0)=>el('[data-field="'+k+'"]').nth(i);
  const linked=el('.sheet').nth(1).locator('.linked');
  async function checkLinks(last=/待重测/){
    await linked.nth(2).waitFor();
    const [a,b,c]=await linked.allInnerTexts();
    assert.match(a,/0\.00/);
    assert.match(b,/待填写/);
    assert.match(c,last);
    assert.doesNotMatch(c,/11\.20/);
    for(const width of [320,390,1360]){
      await p.setViewportSize({width,height:880});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),p.url()+' overflows '+width);
    }
  }
  try{
    await p.goto(url+'/#new?2026-12-29');
    await field('title').fill('Reference review');
    for(let i=0;i<3;i++){
      if(i)await act('add-subject');
      await field('name',i).fill('ABC'[i]);
    }
    await el('#template').selectOption('check');
    await act('add-item');
    await field('link').selectOption({index:1});
    await field('known').fill('0.00');
    await field('known',2).fill('11.20');
    await field('repeat',2).check();
    await checkLinks();
    assert.match(await el('.reading-tally').innerText(),/1 \/ 3/);
    await field('repeat',2).uncheck();
    assert.match(await linked.last().innerText(),/11\.20/);
    assert.match(await el('.reading-tally').innerText(),/2 \/ 3/);
    await field('repeat',2).check();
    await field('known').fill('oops');
    assert.match(await linked.first().innerText(),/请核对数字/);
    assert.match(await el('.reading-tally').innerText(),/0 \/ 3/);
    await field('known').fill('0.00');
    await act('save');
    await p.waitForURL(/#edit\//);
    await p.reload();
    assert.equal(await field('known',2).inputValue(),'11.20');
    assert.ok(await field('repeat',2).isChecked());
    await checkLinks();
    await act('publish');
    await el('#proceed').click();
    await el('.seg [data-go^="execute/"]').click();
    assert.equal(await field('value').inputValue(),'');
    assert.equal(await field('value',2).inputValue(),'');
    await checkLinks();
    await field('value',2).fill('7.50');
    await checkLinks(/7\.50/);
    assert.match(await el('.reading-tally').innerText(),/2 \/ 3/);
    await field('value',1).fill('0');
    assert.match(await el('.reading-tally').innerText(),/3 \/ 3/);
    await field('value',1).clear();
    await field('value',2).clear();
    await checkLinks();
    await field('value',2).fill('7.50');
    assert.equal(await el('[data-field=done]:checked').count(),0);
    await act('apply');
    await p.waitForFunction(()=>document.querySelector('[data-act=apply]')?.disabled);
    await p.reload();
    await checkLinks(/7\.50/);
    assert.equal(await el('[data-field=done]:checked').count(),0);
    await el('.seg [data-go^="original/"]').click();
    await p.waitForURL(/#original\//);
    await checkLinks();
    assert.doesNotMatch(await el('.sheet').last().innerText(),/7\.50/);
    assert.deepEqual(errors,[]);
    console.log('Reference review passed · zero, blank, recheck, live links, reload and original plan');
  }finally{await p.close();}
}

(async()=>{
  const server=spawn('python',['-B','-c',runner],{cwd:path.join(__dirname,'../scripts'),windowsHide:true});
  let stderr='';
  server.stderr.on('data',data=>{stderr+=data;});
  const closed=new Promise(resolve=>server.once('exit',resolve));
  const lines=createInterface({input:server.stdout});
  const url=await new Promise((resolve,reject)=>{
    lines.once('line',resolve);
    server.once('exit',()=>reject(new Error(stderr)));
  });
  try{
    const browser=await chromium.launch({channel:process.env.PW_CHANNEL});
    try{
      await test(browser,url);
      await testPlate(browser,url);
      await testCloning(browser,url);
      await testKnownReferences(browser,url);
    }finally{await browser.close();}
  }finally{
    server.stdin.end();
    assert.equal(await closed,0,stderr);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
