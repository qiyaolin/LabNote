'use strict';
// End-to-end Playwright test for the Modular Executable Experiment Workbench.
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
    with serve(Path(folder).resolve() / "Workbench browser tests", 0) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        print("http://127.0.0.1:"+str(server.server_port)+"/",flush=True)
        try:
            sys.stdin.readline()
        finally:
            server.shutdown()
            thread.join()
`;

async function test(browser, url) {
  const errors = [];
  const p = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  p.setDefaultTimeout(5000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

  async function checkWidths() {
    for (const width of [320, 390, 768, 1024, 1360]) {
      await p.setViewportSize({ width, height: 900 });
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, `Horizontal overflow at ${width}px on ${p.url()}`);
    }
    await p.setViewportSize({ width: 1360, height: 900 });
  }

  try {
    // 1. Open fictional multi-construct Cloning sample
    await p.goto(url + '#modular-sample?2026-12-22');
    await p.locator('[data-wb-title]').waitFor();
    assert.match(await p.locator('[data-wb-title]').inputValue(), /CL-20/);

    // Verify SVG simulated gel rendered with expected band labels
    const gelText = await p.locator('svg.sim-gel').textContent();
    assert.ok(gelText.includes('8200 bp'), 'Simulated gel should show 8200 bp backbone');
    assert.ok(gelText.includes('1400 bp'), 'Simulated gel should show 1400 bp stuffer');
    assert.ok(gelText.includes('1860 bp'), 'Simulated gel should show 1860 bp fragment');

    // Verify Mastermix mode switching (by_template -> per_fragment -> by_template)
    await p.locator('[data-wb-mcfg="mixMode"]').selectOption('per_fragment');
    assert.equal(await p.locator('[data-wb-mod] .wb-subcard').first().isVisible(), true);
    await p.locator('[data-wb-mcfg="mixMode"]').selectOption('by_template');

    // Verify single-source rename propagates everywhere
    const fragName = p.locator('[data-wb-fragment="FR_TAG"] [data-wb-f="name"]');
    await fragName.fill('Frag_Reporter');
    await fragName.dispatchEvent('change');
    const bodyAfterRename = await p.locator('#main').textContent();
    assert.ok(bodyAfterRename.includes('Frag_Reporter'), 'Renamed fragment should sync everywhere');

    await checkWidths();

    // 2. Save draft, reload, publish
    await p.locator('[data-act="wb-save"]').click();
    await p.waitForURL(/#edit\//);
    await p.reload();
    await p.locator('[data-wb-title]').waitFor();
    assert.ok((await p.locator('#main').textContent()).includes('Frag_Reporter'));

    await p.locator('[data-act="wb-publish"]').click();
    await p.locator('#proceed').click();
    await p.waitForURL(/#execute\//);

    // 3. Bench execution: fill missing NanoDrop concentration -> live recalculates Beta-Trunc Gibson!
    const concInput = p.locator('[data-wb-conc="FR_TAG:conc"]');
    await concInput.fill('16.0');
    await concInput.dispatchEvent('change');
    // Override an actual volume and confirm Alpha-Chimera assembly done
    await p.locator('[data-wb-ov="CT_ALPHA:FR_SHORT"]').fill('0.5');
    await p.locator('[data-wb-done="CT_ALPHA"]').first().check();
    await p.locator('[data-act="wb-update"]').click();
    await p.waitForTimeout(300);

    // Check original snapshot vs execute toggle
    await p.locator('button[data-go^="original/"]').click();
    await p.locator('.kicker').waitFor();
    assert.match(await p.locator('.kicker').textContent(), /原计划/);
    await p.locator('button[data-go^="execute/"]').click();
    await p.locator('[data-act="wb-update"]').waitFor();
    await checkWidths();

    // 4. Today view shows scheduled executable modules directly
    await p.locator('nav [data-go="today"]').click();
    await p.locator('.listrow').first().waitFor();
    assert.ok((await p.locator('#main').textContent()).includes('Batch Q5 PCR setup'));
    await checkWidths();

    // 5. Daily Brief automatically builds English draft with recorded NanoDrop, override & confirmation, then archives!
    await p.locator('nav [data-go="brief"]').click();
    await p.locator('.paper').waitFor();
    const briefText = await p.locator('.paper').textContent();
    assert.ok(briefText.includes('Frag_Reporter'), 'English brief includes renamed fragment');
    assert.ok(briefText.includes('16.0 ng/µL'), 'English brief includes bench NanoDrop reading');
    assert.ok(briefText.includes('0.5 uL (calc'), 'English brief records actual volume override');
    assert.ok(briefText.includes('Alpha-Chimera — Confirmed on 2026-12-22'), 'English brief records confirmed construct');

    await p.locator('[data-act="stage"]').click();
    await p.locator('[data-act="approve"]').waitFor();
    await p.locator('[data-act="approve"]').click();
    await p.waitForURL(/#archive/);
    assert.ok((await p.locator('.archive').textContent()).includes('CL-20'));

    assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`);
    console.log('Modular workbench browser test passed across 320..1360px.');
  } finally {
    await p.close();
  }
}

(async () => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
  const args = python === 'py' ? ['-3', '-B', '-c', runner] : ['-B', '-c', runner];
  const proc = spawn(python, args, {
    cwd: path.join(__dirname, '..', 'scripts'),
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const url = await new Promise((resolve, reject) => {
    proc.once('exit', code => reject(new Error('Planner exited with ' + code)));
    createInterface({ input: proc.stdout }).once('line', resolve);
  });
  let browser;
  try {
    const channel = process.env.PW_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);
    browser = await chromium.launch(channel ? { channel } : {});
    await test(browser, url);
  } finally {
    await browser?.close();
    proc.stdin.end();
    await new Promise(resolve => proc.once('exit', resolve));
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
