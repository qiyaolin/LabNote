import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePcrGroups, computeThermocyclerBlocks, computeDigestions, computeDiagnosticDigest,
  computeGelLanes, computeDiagnosticGelLanes, computeAssemblies, constructProgress, parseTemps, parseBands,
} from '../scripts/planner/workbench_engine.js';
import {sampleModularPlan, blankModularPlan, makePaletteModule, makeContextModule} from '../scripts/planner/workbench_sample.js';
import {renderSimulatedGel, renderThermocyclerProfile} from '../scripts/planner/workbench_gel.js';
import {workbenchView, modularTodayEntries} from '../scripts/planner/workbench_view.js';

test('modular cloning sample calculates PCR, Thermocycler, Digestion, Gel Lanes, and Gibson accurately', () => {
  const plan = sampleModularPlan('2026-12-22');
  const pcrMod = plan.modules.find(m => m.type === 'pcr_setup');
  const tcMod = plan.modules.find(m => m.type === 'thermocycler');
  const gelMod = plan.modules.find(m => m.type === 'gel_extraction');
  const asmMod = plan.modules.find(m => m.type === 'assembly');

  // Shared template pooling: pT-101 (Frag_Long + Frag_Mid = 4 tubes), pT-102 (Frag_Short + Frag_Tag = 4 tubes)
  const groups = computePcrGroups(plan, pcrMod);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].tubes, 4);
  assert.equal(groups[1].tubes, 4);
  assert.equal(groups[0].reagents[0].key, 'ddH2O');
  assert.equal(groups[0].reagents.at(-1).key, 'polymerase');

  // Thermocycler splits long fragment (90s override) from 3 short fragments (10-15s) in 1 gradient block
  const blocks = computeThermocyclerBlocks(plan, tcMod);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0].temps, [52, 54, 56, 58]);
  assert.equal(blocks[0].items.length, 3);
  assert.equal(blocks[1].items.length, 1);
  assert.equal(blocks[1].extSec, 90);
  // Long block (90s ext, 5+20 cycles): 120 + 5*(20+30+90) + 20*(20+90) + 600 = 3620s hold time
  assert.equal(blocks[1].runtime.holdSec, 3620);
  assert.ok(blocks[1].runtime.estTotalSec > 4000);
  const tcSvg = renderThermocyclerProfile(blocks[0]);
  assert.ok(tcSvg.includes('<svg') && tcSvg.includes('Stage 1') && tcSvg.includes('Stage 2') && tcSvg.includes('52–58°C'));
  // Switching to 1-stage PCR (stage2Cycles = 0) omits Stage 2 box
  const oneStage = { ...blocks[0], preset: { ...blocks[0].preset, stage2Cycles: 0 } };
  assert.ok(!renderThermocyclerProfile(oneStage).includes('Stage 2'));

  // Shared backbone digestion for both Alpha-Chimera and Beta-Trunc
  const digs = computeDigestions(plan);
  assert.equal(digs.length, 1);
  assert.equal(digs[0].dnaUl, 1);
  assert.equal(digs[0].ddH2O, 42);
  assert.deepEqual(digs[0].constructs, ['Alpha-Chimera', 'Beta-Trunc']);

  // Gel lanes: 1 ladder + 8 PCR tubes + 1 digested backbone (with both backbone + stuffer bands)
  const lanes = computeGelLanes(plan, gelMod);
  assert.equal(lanes.length, 10);
  const digLane = lanes.at(-1);
  assert.equal(digLane.bands.length, 2);
  assert.equal(digLane.bands[0].bp, 8200);
  assert.equal(digLane.bands[1].bp, 1400);
  assert.equal(lanes.find(l => l.id === 'pcr:FR_LONG:56').excised, true);
  assert.equal(lanes.find(l => l.id === 'pcr:FR_LONG:52').excised, false);

  // Assembly: Alpha-Chimera has all 4 concentrations pre-filled; Beta-Trunc awaits FR_TAG
  const asms1 = computeAssemblies(plan, asmMod);
  assert.equal(asms1[0].missing.length, 0);
  assert.equal(asms1[0].actualTotalVol, 10);
  assert.deepEqual(asms1[1].missing, ['Frag_Tag']);

  // Entering FR_TAG concentration live unblocks Beta-Trunc Gibson calculation; override recalculates actualH2O
  gelMod.exec.concentrations.FR_TAG = { conc: '15.0', a260_280: '', a260_230: '', cutFrom: '58°C', day: '2026-12-22' };
  asmMod.exec.overrides = { 'CT_ALPHA:FR_SHORT': '1.0' };
  const asms2 = computeAssemblies(plan, asmMod);
  assert.equal(asms2[1].missing.length, 0);
  assert.equal(asms2[1].actualTotalVol, 10);
  assert.equal(asms2[0].hasOverrides, true);
  assert.ok(asms2[0].actualH2O < asms2[0].ddH2O);

  // Per-construct progress & parseTemps
  assert.deepEqual(parseTemps('52, 56 / 60'), [52, 56, 60]);
  const prog = constructProgress(plan);
  assert.equal(prog.length, 2);
  assert.equal(prog[0].finished, false);

  // Simulated gel SVG & full workbench HTML rendering (draft, execute, original, today)
  const svg = renderSimulatedGel(lanes, '1kb_plus', 1.0);
  assert.ok(svg.includes('<svg') && svg.includes('8200 bp') && svg.includes('1400 bp'));
  assert.ok(svg.includes('非实拍结果'));

  const draftHtml = workbenchView(plan, 'draft', '2026-12-22');
  assert.ok(draftHtml.includes('Alpha-Chimera') && draftHtml.includes('sim-gel'));
  const execHtml = workbenchView({ ...plan, status: 'active' }, 'execute', '2026-12-22');
  assert.ok(execHtml.includes('data-wb-ov=') && execHtml.includes('data-wb-done='));

  const today = modularTodayEntries({ plans: [{ ...plan, status: 'active' }] }, '2026-12-22');
  assert.equal(today.tasks.length, 6);

  const blank = blankModularPlan('2026-12-22');
  assert.ok(workbenchView(blank, 'draft', '2026-12-22').includes('Construct_A'));

  // Insert diagnostic digest + diagnostic screening gel right after Miniprep via palette
  const miniIdx = plan.modules.findIndex(m => m.type === 'miniprep');
  plan.modules[miniIdx].exec.candidates.CT_ALPHA[0].conc = '150';
  plan.modules[miniIdx].exec.candidates.CT_ALPHA[0].screenOk = true;
  plan.modules[miniIdx].exec.candidates.CT_ALPHA[0].sentSeq = true;
  const diagDig = makePaletteModule('diagnostic_digest', '2026-12-24');
  diagDig.config.expectedBands.CT_ALPHA = parseBands('6200, 2800, 1400');
  const diagGel = makePaletteModule('diagnostic_gel', '2026-12-24');
  plan.modules.splice(miniIdx + 1, 0, diagDig, diagGel);

  const dCalc = computeDiagnosticDigest(plan, diagDig);
  assert.equal(dCalc.count, 5);
  assert.equal(dCalc.rows[0].dnaUl, 2);
  assert.equal(dCalc.rows[0].ddH2O, 6.4);
  const { lanes: dLanes, entries: dEntries } = computeDiagnosticGelLanes(plan, diagGel);
  assert.equal(dLanes.length, 6);
  assert.deepEqual(dEntries[0].expectedBands, [6200, 2800, 1400]);
  const diagHtml = workbenchView({ ...plan, status: 'active' }, 'execute', '2026-12-24');
  assert.ok(diagHtml.includes('流程排期与模块') && diagHtml.includes('添加通用模块') && diagHtml.includes('6200 + 2800 + 1400 bp') && diagHtml.includes('已标记送测'));

  // Context-aware module creation: digestion/gel after Miniprep default to diagnostic, before Miniprep default to backbone/extraction
  assert.equal(makeContextModule('digestion', '2026-12-22', { afterMiniprep: false }).config.purpose, 'backbone');
  assert.equal(makeContextModule('digestion', '2026-12-24', { afterMiniprep: true }).config.purpose, 'diagnostic');
  assert.equal(makeContextModule('gel_extraction', '2026-12-22', { afterMiniprep: false }).config.purpose, 'extraction');
  assert.equal(makeContextModule('gel_extraction', '2026-12-24', { afterMiniprep: true }).config.purpose, 'diagnostic');

  // Empty middle spacer lanes preserve exact numbering & render cleanly in stacked gel studio
  gelMod.config.emptyAfter = ['ladder'];
  const spacedLanes = computeGelLanes(plan, gelMod);
  assert.equal(spacedLanes[1].kind, 'empty');
  assert.equal(spacedLanes.length, lanes.length + 1);
  diagGel.config.emptyAfter = ['ladder'];
  const { lanes: dSpaced, entries: dSpacedEntries } = computeDiagnosticGelLanes(plan, diagGel);
  assert.equal(dSpaced[1].kind, 'empty');
  assert.equal(dSpacedEntries[0].laneNum, 3); // L1=Marker, L2=Empty, L3=first candidate
  assert.equal(dSpaced[2].screenOk, true);
  assert.equal(dSpaced[2].sentSeq, true);
});
