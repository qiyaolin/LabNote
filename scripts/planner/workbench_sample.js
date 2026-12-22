// Factory for blank modular plans and a 100% fictional multi-construct Cloning showcase.
import {uid} from './protocol.js';
import {PCR_PRESETS, MODULE_META} from './workbench_engine.js';

export const UNIVERSAL_BRICKS = [
  { type: 'pcr_setup', label: 'PCR 配液' },
  { type: 'thermocycler', label: '热循环' },
  { type: 'digestion', label: '酶切消化' },
  { type: 'gel_extraction', label: '琼脂糖电泳' },
  { type: 'assembly', label: 'DNA 组装' },
  { type: 'transformation', label: '转化' },
  { type: 'miniprep', label: 'Miniprep' },
  { type: 'sequencing', label: '测序核对' },
  { type: 'midiprep', label: 'Midiprep' },
];

export function makeContextModule(type, day = null, { afterMiniprep = false } = {}) {
  if (type === 'digestion' && afterMiniprep) {
    return makePaletteModule('diagnostic_digest', day);
  }
  if (type === 'gel_extraction' && afterMiniprep) {
    return makePaletteModule('diagnostic_gel', day);
  }
  return makeModule(type, day);
}

export const PALETTE_ITEMS = [
  { key: 'pcr_setup', type: 'pcr_setup', group: '扩增与载体', label: 'PCR 配液' },
  { key: 'thermocycler', type: 'thermocycler', group: '扩增与载体', label: '热循环程序' },
  { key: 'digestion', type: 'digestion', group: '扩增与载体', label: '载体酶切' },
  { key: 'gel_extraction', type: 'gel_extraction', group: '纯化与组装', label: '回收电泳与胶图' },
  { key: 'assembly', type: 'assembly', group: '纯化与组装', label: 'DNA 组装' },
  { key: 'transformation', type: 'transformation', group: '下游验证与收尾', label: '感受态转化' },
  { key: 'miniprep', type: 'miniprep', group: '下游验证与收尾', label: 'Miniprep' },
  { key: 'diagnostic_digest', type: 'digestion', group: '下游验证与收尾', label: '诊断酶切验证' },
  { key: 'diagnostic_gel', type: 'gel_extraction', group: '下游验证与收尾', label: '鉴定电泳与模拟胶图' },
  { key: 'sequencing', type: 'sequencing', group: '下游验证与收尾', label: '测序核对' },
  { key: 'midiprep', type: 'midiprep', group: '下游验证与收尾', label: 'Midiprep' },
];

export function makePaletteModule(key, day = null) {
  if (key === 'diagnostic_digest') {
    return makeModule('digestion', day, {
      title: 'Diagnostic restriction digest',
      config: {
        purpose: 'diagnostic',
        diagnosticEnzymes: ['EcoRI-HF', 'BamHI-HF'],
        reactionVol: 10,
        targetInputNg: 300,
        enzymeVol: 0.3,
        excessPct: 10,
        buffer: 'rCutSmart (10X)',
        incubateTemp: '37°C',
        incubateTime: '30 min',
        expectedBands: {},
        note: 'Confirm expected band pattern on gel before sending candidates for sequencing.',
      },
    });
  }
  if (key === 'diagnostic_gel') {
    return makeModule('gel_extraction', day, {
      title: 'Diagnostic screening gel',
      config: { purpose: 'diagnostic', ladder: '1kb_plus', gelPct: 1.0, showRatios: false },
    });
  }
  return makeModule(key, day);
}

export function makeModule(type, day = null, extra = {}) {
  const meta = MODULE_META[type] || { defaultTitle: type };
  const configs = {
    pcr_setup: {
      polymerase: 'Q5 High-Fidelity (NEB M0491)',
      reactionVol: 50,
      excessPct: 10,
      mixMode: 'by_template',
      premixPrimers: true,
      dilutionHint: 'Dilute primers from 100 µM to 10 µM; ensure template DNA < 1,000 ng per reaction.',
    },
    thermocycler: {
      presets: structuredClone(PCR_PRESETS),
      defaultPreset: 'gibson_2stage',
      extRateSecPerKb: 30,
      groupThresholdSec: 25,
      fragmentOverrides: {},
    },
    digestion: {
      purpose: 'backbone',
      note: 'Check enzyme volume and incubation temperature on NEB when using non-37°C enzymes.',
      diagnosticEnzymes: [],
      reactionVol: 50,
      targetInputNg: 2000,
      enzymeVol: 1.0,
      excessPct: 10,
      buffer: 'rCutSmart (10X)',
      incubateTemp: '37°C',
      incubateTime: '1 h',
      expectedBands: {},
    },
    gel_extraction: { purpose: 'extraction', ladder: '1kb_plus', gelPct: 1.0, showRatios: false },
    assembly: {
      gibson: { totalVol: 10, masterMixVol: 3, vectorNg: 50, molarRatio: 3, pipetteMin: 0.2 },
      ligation: { totalVol: 10, bufferVol: 1, ligaseVol: 0.5, vectorNg: 50, molarRatio: 3, pipetteMin: 0.2 },
      includeNegControl: false,
      perConstruct: {},
    },
    transformation: { competentCells: 'Mach1', dnaVolUl: 2.0, recoveryTime: '45 min at 37°C' },
    miniprep: { defaultColonies: 3 },
    sequencing: { provider: '' },
    midiprep: {},
  };
  const execs = {
    gel_extraction: { overrides: {}, done: {}, concentrations: {}, observations: {} },
    miniprep: { overrides: {}, done: {}, candidates: {} },
    midiprep: { overrides: {}, done: {}, concentrations: {} },
  };
  return {
    id: uid('M'),
    type,
    title: extra.title || meta.defaultTitle,
    day,
    originalDay: null,
    notes: extra.notes || '',
    config: { ...(configs[type] || {}), ...(extra.config || {}) },
    exec: execs[type] ? structuredClone(execs[type]) : { overrides: {}, done: {} },
  };
}

export function blankModularPlan(day) {
  const bbId = uid('BB');
  const frId = uid('FR');
  const ctId = uid('CT');
  return {
    id: uid('W'),
    kind: 'modular',
    title: 'Cloning Plan',
    status: 'draft',
    objects: {
      backbones: [{
        id: bbId, name: 'pVEC-01', sourceType: 'digest', lengthBp: 8000, totalPlasmidBp: 9200,
        stockConc: 2000, targetInputNg: 2000, enzymes: ['EcoRI-HF', 'AgeI-HF'],
        buffer: 'rCutSmart (10X)', reactionVol: 50, enzymeVol: 1.0, incubateTemp: '37°C', incubateTime: '1 h',
      }],
      fragments: [{
        id: frId, name: 'Insert_A', lengthBp: 1200, templateName: 'pTMP-01',
        templateConc: 500, templateInputNg: 500, primerF: 'O101', primerR: 'O102',
        annealingTemps: [54, 58], highGC: false,
      }],
      constructs: [{
        id: ctId, name: 'Construct_A', designId: uid('DS').toUpperCase(), designLabel: 'v1', designFile: '',
        backboneId: bbId, fragmentIds: [frId], assemblyMethod: 'gibson', antibiotic: 'Ampicillin',
        needsMidiprep: false, seqStatus: 'not_sent', confirmedCandidate: '', benchlingId: '', sufficientForUse: false,
      }],
    },
    modules: [
      makeModule('pcr_setup', day),
      makeModule('thermocycler', day),
      makeModule('digestion', day),
      makeModule('gel_extraction', day),
      makeModule('assembly', day),
      makeModule('transformation', day),
      makeModule('miniprep', null),
      makeModule('sequencing', null),
    ],
  };
}

function addDays(iso, delta) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function sampleModularPlan(day) {
  const day3 = addDays(day, 2);
  const pcr = makeModule('pcr_setup', day, { title: 'Batch Q5 PCR setup', config: { excessPct: 5 } });
  const tc = makeModule('thermocycler', day, {
    title: 'Thermocycler runs (gradient)',
    config: { fragmentOverrides: { FR_LONG: { extSec: 90 } } },
  });
  const dig = makeModule('digestion', day, { title: 'Shared backbone digestion' });
  const gel = makeModule('gel_extraction', day, { title: 'Agarose gel & extraction' });
  // Pre-fill 3 of 5 recovery concentrations so user sees live Gibson math AND one pending input to type in!
  gel.exec.concentrations = {
    BB_VEC: { conc: '82.4', a260_280: '', a260_230: '', cutFrom: 'Digest', day },
    FR_LONG: { conc: '24.6', a260_280: '', a260_230: '', cutFrom: '56°C', day },
    FR_MID: { conc: '14.2', a260_280: '', a260_230: '', cutFrom: '56°C', day },
    FR_SHORT: { conc: '6.8', a260_280: '', a260_230: '', cutFrom: '54°C', day },
  };
  const asm = makeModule('assembly', day, { title: 'Gibson assembly' });
  const tf = makeModule('transformation', day, { title: 'Mach1 transformation & plating' });
  const mini = makeModule('miniprep', day3, { title: 'Colony picking & Miniprep' });
  mini.exec.candidates = {
    CT_ALPHA: [
      { id: 'C1', label: 'A-1', conc: '', screenOk: false, sentSeq: false, day: null },
      { id: 'C2', label: 'A-2', conc: '', screenOk: false, sentSeq: false, day: null },
      { id: 'C3', label: 'A-3', conc: '', screenOk: false, sentSeq: false, day: null },
    ],
    CT_BETA: [
      { id: 'C1', label: 'B-1', conc: '', screenOk: false, sentSeq: false, day: null },
      { id: 'C2', label: 'B-2', conc: '', screenOk: false, sentSeq: false, day: null },
    ],
  };
  const seq = makeModule('sequencing', null, { title: 'Sequencing review & Benchling ID' });
  const midi = makeModule('midiprep', null, { title: 'Midiprep (on demand)' });

  return {
    id: uid('W'),
    kind: 'modular',
    title: 'CL-20 · Chimera Panel (Demo)',
    status: 'draft',
    objects: {
      backbones: [{
        id: 'BB_VEC', name: 'pVEC-801', sourceType: 'digest', lengthBp: 8200, totalPlasmidBp: 9600,
        stockConc: 2000, targetInputNg: 2000, enzymes: ['EcoRI-HF', 'AgeI-HF'],
        buffer: 'rCutSmart (10X)', reactionVol: 50, enzymeVol: 1.0, incubateTemp: '37°C', incubateTime: '1 h',
      }],
      fragments: [
        {
          id: 'FR_LONG', name: 'Frag_Long', lengthBp: 1860, templateName: 'pT-101',
          templateConc: 500, templateInputNg: 500, primerF: 'O101', primerR: 'O102',
          annealingTemps: [52, 56], highGC: false,
        },
        {
          id: 'FR_MID', name: 'Frag_Mid', lengthBp: 410, templateName: 'pT-101',
          templateConc: 500, templateInputNg: 500, primerF: 'O103', primerR: 'O104',
          annealingTemps: [52, 56], highGC: false,
        },
        {
          id: 'FR_SHORT', name: 'Frag_Short', lengthBp: 185, templateName: 'pT-102',
          templateConc: 500, templateInputNg: 500, primerF: 'O105', primerR: 'O106',
          annealingTemps: [54, 58], highGC: false,
        },
        {
          id: 'FR_TAG', name: 'Frag_Tag', lengthBp: 320, templateName: 'pT-102',
          templateConc: 500, templateInputNg: 500, primerF: 'O107', primerR: 'O108',
          annealingTemps: [54, 58], highGC: false,
        },
      ],
      constructs: [
        {
          id: 'CT_ALPHA', name: 'Alpha-Chimera', designId: 'DS-ALPHA1', designLabel: 'v1',
          designFile: 'DemoPanel/Alpha/Alpha-Chimera.dna',
          backboneId: 'BB_VEC', fragmentIds: ['FR_LONG', 'FR_MID', 'FR_SHORT'],
          assemblyMethod: 'gibson', antibiotic: 'Ampicillin',
          needsMidiprep: true, seqStatus: 'not_sent', confirmedCandidate: '', benchlingId: '', sufficientForUse: false,
        },
        {
          id: 'CT_BETA', name: 'Beta-Trunc', designId: 'DS-BETA1', designLabel: 'v1',
          designFile: 'DemoPanel/Beta/Beta-Trunc.dna',
          backboneId: 'BB_VEC', fragmentIds: ['FR_LONG', 'FR_TAG'],
          assemblyMethod: 'gibson', antibiotic: 'Ampicillin',
          needsMidiprep: false, seqStatus: 'not_sent', confirmedCandidate: '', benchlingId: '', sufficientForUse: false,
        },
      ],
    },
    modules: [pcr, tc, dig, gel, asm, tf, mini, seq, midi],
  };
}
