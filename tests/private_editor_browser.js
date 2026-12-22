'use strict';
// Node + Playwright. The server and the entire notebook live only for this test.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {chromium} = require('playwright');

const runner = `
import json, sys, tempfile, threading
from contextlib import closing
from pathlib import Path
import journal, vault
from private_editor import serve

with tempfile.TemporaryDirectory() as folder:
    root = Path(folder).resolve() / "Fictional catalog"
    with closing(vault.connect(root, create=True, demo=False)) as db:
        draft = journal.jot(db, "First catalog entry", title="Catalog notes")["draft"]
        guide = journal.jot(db, "Private template note", template_title="Guide")["draft"]
        journal.update_outline(db, guide, 1, [
            dict(type="section", title="Catalog sources", scope="Per item", description="Source label")
        ])
    with serve(root, 0) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            print(json.dumps(dict(port=server.server_port, key=server.token, draft=draft)), flush=True)
            sys.stdin.readline()
        finally:
            server.shutdown()
            thread.join()
`;

async function withEditor(browser,{port,key,draft},test) {
  const page=await browser.newPage({viewport:{width:1360,height:860}});
  page.setDefaultTimeout(5000);
  const el=selector=>page.locator(selector);
  const problems=[];
  page.on('pageerror',error=>problems.push(error.name));
  const origin='http://127.0.0.1:'+port;
  page.on('request',req=>{
    if(!req.url().startsWith(origin+'/') || req.url().includes(key)) problems.push('unexpected request');
  });
  async function widths() {
    for(const width of [320,390,768,1024,1360]){
      await page.setViewportSize({width,height:860});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
    }
  }
  async function save() {
    const response=page.waitForResponse(r=>r.url()===origin+'/api' && r.request().postDataJSON().action==='save');
    await el('#save').click();
    assert.equal((await response).status(),200);
    await page.waitForFunction(()=>!document.querySelector('#fields').disabled && document.querySelector('#save').disabled);
  }
  try{
    await page.goto(origin+'/#'+new URLSearchParams({key,draft}));
    await el('#title').waitFor();
    assert.ok(!page.url().includes(key),'Session key remained in address bar');
    await test({page,el,draft,save,widths});
    assert.deepEqual(problems,[]);
  }catch(error){
    for(const selector of ['#status','#notice']){
      const message=await el(selector).textContent({timeout:300}).catch(()=>'');
      if(message && !message.includes(key) && !message.includes('://'))console.error(message);
    }
    throw error;
  }finally{await page.close();}
}

async function test({page,el,draft,save,widths}) {
  async function details(){
    await el('#show-details').click();
    await el('#body').waitFor();
  }
  const title='Revised catalog';
  const text='Second entry\n</textarea><img id="unexpected-element" src="bad">';
  const label='Catalog <A> & notes';
  const location='archive/2026/'+'document-'.repeat(16)+'index.txt';
  const ref=el('.ref-row').last();
  const count=async()=> (await el('#ref-count').innerText()).replace(/\s/g,'');
  await details();
  assert.equal(await el('#body').inputValue(),'First catalog entry');
  assert.equal(await el('#title').inputValue(),'Catalog notes');
  await el('#title').fill(title);
  await el('#body').fill(text);
  await el('#add-ref').click();
  await ref.locator('[data-field=label]').fill(label);
  assert.match(await count(),/0\/1/);
  await ref.locator('[data-field=location]').fill(location);
  assert.match(await count(),/1\/1/);
  const guide=await el('#template option').filter({hasText:'Guide'}).getAttribute('value');
  assert.ok(guide);
  await el('#template').selectOption(guide);
  assert.match(await el('#snapshot').textContent(),/Catalog sources/);
  await widths();
  await save();
  assert.ok(await el('#body').isVisible(),'Saving left the details tab');
  await page.reload();
  await details();
  assert.equal(await el('#body').inputValue(),text);
  assert.equal(await el('#title').inputValue(),title);
  assert.equal(await el('#template').inputValue(),guide);
  assert.match(await el('#snapshot').textContent(),/Catalog sources/);
  assert.equal(await ref.locator('[data-field=label]').inputValue(),label);
  assert.equal(await ref.locator('[data-field=location]').inputValue(),location);
  assert.match(await count(),/1\/1/);
  assert.equal(await el('#unexpected-element').count(),0);
  await el('#history').click();
  const history=el('#history-dialog');
  await history.waitFor();
  assert.match(await history.textContent(),/First catalog entry/);
  assert.equal(await history.locator('input:read-write,textarea:read-write,[contenteditable=true]').count(),0);
  await page.keyboard.press('Escape');
  await history.waitFor({state:'hidden'});
  assert.equal(await el('#body').inputValue(),text);
  assert.equal(await el('#unexpected-element').count(),0);
  await el('#new').click();
  await page.waitForFunction(()=>document.querySelector('#title').value==='');
  await details();
  assert.equal(await el('#body').inputValue(),'');
  assert.equal(await el('#template').inputValue(),'');
  assert.equal(await el('[data-field=location]').count(),0);
  await el('#title').fill('Second catalog');
  await el('#body').fill('Independent note');
  await save();
  await el('[data-draft="'+draft+'"]').click();
  await page.waitForFunction(()=>document.querySelector('#title')?.value==='Revised catalog');
  await details();
  assert.equal(await el('#body').inputValue(),text);
  assert.equal(await el('[data-draft]').count(),2);
  console.log('Private editor passed · draft edits, references, template, history, reload, new draft and 5 widths');
}

async function testWorkbook({page,el,save,widths}) {
  const cell=address=>el('td[data-cell="'+address+'"]');
  const sheet=name=>el('[data-sheet]').filter({hasText:name}).click();
  async function enter(address,raw){
    await cell(address).click();
    await el('#formula').fill(raw);
    await el('#formula').press('Enter');
  }
  async function verify(total){
    await sheet('Sheet2');
    assert.equal((await cell('A1').innerText()).trim(),String(total));
    assert.equal((await cell('B1').innerText()).trim(),String(total*2));
    await cell('A1').click();
    assert.equal(await el('#formula').inputValue(),'=Sheet1!A1+Sheet1!B1');
  }
  assert.equal(await el('#title').inputValue(),'','A blank launch opened an unrelated note');
  await el('#title').fill('Office inventory');
  await enter('A1','0.00');
  await el('#add-sheet').click();
  await sheet('Sheet2');
  await enter('A1','=Sheet1!A1+Sheet1!B1');
  assert.match(await cell('A1').innerText(),/待填写/);
  await cell('A1').click();
  await el('#cell-info button').click();
  assert.equal(await el('#address').textContent(),'B1');
  assert.equal(await el('[data-sheet][aria-pressed=true]').textContent(),'Sheet1');
  await enter('B1','7');
  await sheet('Sheet2');
  assert.equal((await cell('A1').innerText()).trim(),'7');
  await enter('B1','=A1*2');
  await verify(7);
  await widths();
  await el('#show-details').click();
  await el('#show-grid').click();
  await verify(7);
  await save();
  await page.reload();
  await verify(7);
  await sheet('Sheet1');
  await cell('A1').click();
  assert.equal(await el('#formula').inputValue(),'0.00');
  await enter('B1','9');
  await verify(9);
  await save();
  await page.reload();
  await verify(9);
  await sheet('Sheet1');
  page.once('dialog',dialog=>dialog.accept('Input costs'));
  await el('#rename-sheet').click();
  await sheet('Sheet2');
  assert.equal(await cell('B1').innerText(),'18');
  await cell('A1').click();
  assert.match(await el('#formula').inputValue(),/Input costs/);
  await cell('C1').click();
  await el('#formula').fill('=');
  await sheet('Input costs');
  await cell('B1').click();
  await el('#formula').press('Enter');
  assert.equal(await cell('C1').innerText(),'9');
  await cell('D1').click();
  await cell('D1').evaluate(element=>{
    const clipboardData=new DataTransfer();
    clipboardData.setData('text/plain','3\t4\n5\t=SUM(D1:D2)');
    element.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
  });
  assert.equal(await cell('E2').innerText(),'8');
  await el('#undo-sheet').click();
  assert.equal(await cell('E2').textContent(),'');
  await el('#redo-sheet').click();
  assert.equal(await cell('E2').innerText(),'8');
  await enter('F1','=SUM(D:D)');
  await cell('F1').click();
  assert.match(await el('#cell-info').textContent(),/D:D/);
  await enter('G1','=Unlisted!A1');
  await cell('G1').click();
  assert.match(await el('#cell-info').textContent(),/#REF!/);
  await enter('G1','=D1*$E$1');
  await cell('G1').click();
  await cell('G2').click({modifiers:['Shift']});
  await el('#fill-down').click();
  await cell('G2').click();
  assert.equal(await el('#formula').inputValue(),'=D2*$E$1');
  assert.equal(await cell('G2').innerText(),'20');
  await save();
  await page.goto(new URL(page.url()).origin);
  await el('#title').waitFor();
  assert.equal(await el('#title').inputValue(),'Office inventory');
  await sheet('Sheet2');
  assert.equal(await cell('B1').innerText(),'18');
  assert.equal(await cell('C1').innerText(),'9');
  assert.equal(await cell('F1').innerText(),'8');
  assert.equal(await cell('G2').innerText(),'20');
  await el('#example').click();
  await sheet('Summary');
  await cell('B4').click();
  await el('#cell-info button').click();
  assert.equal(await el('#address').textContent(),'C3');
  await enter('C3','100');
  await sheet('Summary');
  assert.equal(await cell('B3').innerText(),'185.5');
  assert.equal(await cell('B4').innerText(),'224.5');
  assert.ok(await el('#save').isDisabled());
  await page.keyboard.press('Control+s');
  await el('#example').click();
  assert.equal(await el('#title').inputValue(),'Office inventory');
  await sheet('Sheet2');
  assert.equal(await cell('G2').innerText(),'20');
  await el('#new').click();
  await cell('A1').click();
  await page.keyboard.type('=5*6');
  const saved=page.waitForResponse(r=>r.request().postDataJSON()?.action==='save');
  await page.keyboard.press('Control+s');
  assert.equal((await saved).status(),200);
  await page.waitForFunction(()=>!document.querySelector('#fields').disabled && document.querySelector('#save').disabled);
  await page.reload();
  await cell('A1').waitFor();
  assert.equal(await cell('A1').innerText(),'30');
  assert.equal(await el('#formula').inputValue(),'=5*6');
  console.log('Private workbook passed · pending, links, 5 widths, rename, point, paste, undo/redo, error correction, fill, save, reopen, isolated example, Ctrl+S while editing');
}

(async()=>{
  const child=spawn('python',['-B','-c',runner],{cwd:path.join(__dirname,'../scripts'),windowsHide:true});
  const closed=once(child,'exit');
  const lines=createInterface({input:child.stdout});
  try{
    const [line]=await Promise.race([once(lines,'line'),closed]);
    assert.equal(typeof line,'string','Temporary editor did not start');
    const browser=await chromium.launch({channel:process.env.PW_CHANNEL});
    const session=JSON.parse(line);
    try{
      await withEditor(browser,session,test);
      await withEditor(browser,{...session,draft:''},testWorkbook);
    }finally{await browser.close();}
  }finally{
    child.stdin.end();
    assert.equal((await closed)[0],0,'Temporary editor exited with an error');
  }
})().catch(error=>{
  // A failed navigation can put the launch fragment into Playwright's error message.
  const first=error.message.split('\n')[0];
  console.error(error.name, /:\/\/|key=/.test(first)?'Editor navigation failed':first);
  process.exitCode=1;
});
