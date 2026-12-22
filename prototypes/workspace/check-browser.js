'use strict';
// Run with Playwright installed. Set PW_CHANNEL to select a local browser, e.g. msedge.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

async function check(browser, width) {
  const page = await browser.newPage({viewport:{width, height:860}, hasTouch:width<500});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('console', msg=>{ if (msg.type()==='error') errors.push(msg.text()); });
  await page.route(/^https?:/, route=>{
    errors.push(route.request().url());
    return route.abort();
  });
  const el = selector=>page.locator(selector);
  const click = selector=>el(selector).click();
  const count = id=>el('progress[aria-label="Plasmid '+id+' 全程进度"]').getAttribute('value');
  async function view(name) {
    await page.getByRole('heading',{level:1, name, exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), name+' '+width);
  }

  await page.goto(pathToFileURL(path.join(__dirname,'index.html')).href);
  await view('今日工作');
  assert.equal(await el('.linkrow').count(), 2);
  assert.match(await el('.linkrow[href="#image"]').innerText(), /PL-02[\s\S]*well B03/);
  assert.match(await el('main').innerText(), /PL-02 · Well B04/);
  assert.equal(await count('B'), '4');
  if (width===1360 && process.argv[2]) await page.screenshot({path:process.argv[2],fullPage:true});
  await click('.linkrow[href="#execute"]');
  await view('现场执行');
  const field=el('[data-value=B]');
  await field.fill('invalid');
  await field.press('Enter');
  assert.equal(await field.inputValue(), '31.20');
  await field.fill('33.00');
  await field.press('Enter');
  assert.equal(await count('B'), '4');
  await click('[data-done=B]');
  assert.equal(await count('B'), '5');
  await click('.primary');
  await view('收工简报');
  assert.match(await el('.paper').innerText(), /Plasmid B[^\n]*confirmed[^\n]*33\.00/);
  await click('.primary');
  await view('本次计划');
  await click('[data-move=C]');
  await click('.seg a[href="#original"]');
  await view('原计划');
  assert.equal(await el('.blank').count(), 3);
  assert.equal(await el('article input, article button').count(), 0);
  assert.doesNotMatch(await el('article').innerText(), /33\.00|12 月 16 日/);
  await click('.primary');
  await view('本次计划');
  assert.match(await el('article').innerText(), /33\.00/);
  await click('[data-date="16"]');
  await click('.primary');
  await view('现场执行');
  assert.equal(await el('[data-value]').count(), 1);
  assert.equal(await el('[data-value=C]').inputValue(), '');
  await click('[data-done=C]');
  assert.equal(await count('C'), '4');
  await click('nav a[href="#today"]');
  await view('今日工作');
  await click('[data-action=receive]');
  assert.equal(await count('D'), '8');
  assert.match(await el('aside').innerText(), /报告已到，待核对/);
  await click('[data-date="15"]');
  assert.equal(await count('C'), '3');
  assert.match(await el('aside').innerText(), /等待外部报告/);
  await click('.linkrow[href="#image"]');
  await view('阅图记录');
  assert.match(await el('article').innerText(), /Glass-bottom 96-well plate PL-02/);
  assert.match(await el('article').innerText(), /4 个孔中已完成 3 个/);
  await click('[data-review]');
  await click('nav a[href="#brief"]');
  await view('收工简报');
  const note=await el('.paper').innerText();
  assert.match(note,/Rescheduled to Dec 16/);
  assert.match(note,/PL-02, well B03 — Review confirmed/);
  assert.match(note,/PL-02, well B04 imaging — Outstanding from Dec 14/);
  await click('#reset');
  await view('今日工作');
  assert.equal(await count('B'), '4');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(width+'px passed');
}

(async()=>{
  const browser = await chromium.launch({channel:process.env.PW_CHANNEL});
  try {
    for (const width of [1360, 1024, 768, 390, 320]) await check(browser, width);
  } finally {
    await browser.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
