// Pure biochemical calculation engine for LabNote modular executable plans.
// Zero DOM dependencies so it can be unit-tested directly in Node and matched with Python backend.

export const PCR_PRESETS = {
  gibson_2stage: {
    id: 'gibson_2stage',
    name: 'Gibson 2-stage PCR (5 + 20 cycles)',
    initTemp: 98,
    initSec: 120,
    stage1Cycles: 5,
    stage1DenatTemp: 98,
    stage1DenatSec: 20,
    stage1AnnealSec: 30,
    stage2Cycles: 20,
    stage2DenatTemp: 98,
    stage2DenatSec: 20,
    extTemp: 72,
    finalExtSec: 600,
    holdTemp: 4,
  },
  q5_routine: {
    id: 'q5_routine',
    name: 'NEB Q5 Routine 3-step (30 cycles)',
    initTemp: 98,
    initSec: 30,
    stage1Cycles: 30,
    stage1DenatTemp: 98,
    stage1DenatSec: 10,
    stage1AnnealSec: 20,
    stage2Cycles: 0,
    stage2DenatTemp: 98,
    stage2DenatSec: 10,
    extTemp: 72,
    finalExtSec: 120,
    holdTemp: 4,
  },
};

export const MODULE_META = {
  pcr_setup: { label: 'PCR 体系配制', defaultTitle: 'PCR reaction setup', stage: 'PCR' },
  thermocycler: { label: 'PCR 热循环程序', defaultTitle: 'Thermocycler program', stage: 'PCR' },
  digestion: { label: '限制性内切酶消化', defaultTitle: 'Backbone digestion', stage: 'Digestion' },
  gel_extraction: { label: '电泳与切胶回收', defaultTitle: 'Electrophoresis & gel extraction', stage: 'Gel & QC' },
  assembly: { label: 'DNA 组装（Gibson / Ligation）', defaultTitle: 'DNA assembly', stage: 'Assembly' },
  transformation: { label: '感受态转化', defaultTitle: 'Transformation', stage: 'Transformation' },
  miniprep: { label: '挑菌与 Miniprep', defaultTitle: 'Colony picking & Miniprep', stage: 'Miniprep' },
  sequencing: { label: '测序核对与登记', defaultTitle: 'Sequencing & Benchling ID', stage: 'Sequencing' },
  midiprep: { label: '按需 Midiprep', defaultTitle: 'Midiprep', stage: 'Midiprep' },
};

export const r = (value, digits = 1) => {
  const f = 10 ** digits;
  return Math.round((Number(value) + 1e-12) * f) / f;
};

export const fmtSec = sec => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
};

export function parseTemps(text) {
  const nums = String(text ?? '')
    .split(/[,;/\s]+/)
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n >= 35 && n <= 85)
    .map(n => r(n, 1));
  return nums.length ? nums : [55];
}

export function activeFragments(plan) {
  const used = new Set(plan.objects.constructs.flatMap(c => c.fragmentIds || []));
  if (!used.size) return [...plan.objects.fragments];
  return plan.objects.fragments.filter(f => used.has(f.id));
}

export function activePcrBackbones(plan) {
  const used = new Set(plan.objects.constructs.map(c => c.backboneId).filter(Boolean));
  const list = used.size ? plan.objects.backbones.filter(b => used.has(b.id)) : plan.objects.backbones;
  return list.filter(b => b.sourceType === 'pcr');
}

export function activeReadyBackbones(plan) {
  const used = new Set(plan.objects.constructs.map(c => c.backboneId).filter(Boolean));
  const list = used.size ? plan.objects.backbones.filter(b => used.has(b.id)) : plan.objects.backbones;
  return list.filter(b => b.sourceType === 'ready');
}

export function activePcrTargets(plan) {
  const list = activeFragments(plan).map(f => ({ ...f, role: 'fragment' }));
  for (const b of activePcrBackbones(plan)) {
    list.push({
      id: b.id,
      name: b.name,
      lengthBp: Number(b.lengthBp),
      templateName: b.name,
      templateConc: Number(b.stockConc) || 500,
      templateInputNg: Math.min(Number(b.targetInputNg) || 500, 1000),
      primerF: b.primerF || '',
      primerR: b.primerR || '',
      annealingTemps: b.annealingTemps?.length ? b.annealingTemps : [54, 58],
      highGC: !!b.highGC,
      role: 'backbone_pcr',
    });
  }
  return list;
}

export function constructWholeLengthBp(plan, ct) {
  const bb = plan.objects.backbones.find(b => b.id === ct.backboneId);
  const frMap = new Map(plan.objects.fragments.map(f => [f.id, f]));
  const ins = (ct.fragmentIds || []).reduce((s, id) => s + Number(frMap.get(id)?.lengthBp || 0), 0);
  return (bb ? Number(bb.lengthBp) : 0) + ins;
}

export function activeDigestBackbones(plan) {
  const used = new Set(plan.objects.constructs.map(c => c.backboneId).filter(Boolean));
  const list = used.size ? plan.objects.backbones.filter(b => used.has(b.id)) : plan.objects.backbones;
  return list.filter(b => b.sourceType === 'digest');
}

export function computePcrGroups(plan, mod) {
  const cfg = mod.config;
  const vol = Number(cfg.reactionVol) || 50;
  const excess = 1 + (Number(cfg.excessPct) || 0) / 100;
  const mode = cfg.mixMode || 'by_template';
  const frags = activePcrTargets(plan);
  if (!frags.length) return [];

  const perTube = f => {
    const buf = vol / 5;
    const dntp = vol / 50;
    const pf = vol / 20;
    const pr = vol / 20;
    const pol = vol / 100;
    const gc = f.highGC ? vol / 5 : 0;
    const tpl = Number(f.templateConc) > 0 ? Number(f.templateInputNg) / Number(f.templateConc) : 0;
    const h2o = Math.max(0, vol - (buf + dntp + pf + pr + pol + gc + tpl));
    return {
      buffer: r(buf, 2),
      dntps: r(dntp, 2),
      primerF: r(pf, 2),
      primerR: r(pr, 2),
      template: r(tpl, 2),
      polymerase: r(pol, 2),
      gcEnhancer: r(gc, 2),
      ddH2O: r(h2o, 2),
      total: r(vol, 1),
    };
  };

  const buckets = new Map();
  for (const f of frags) {
    let bkey;
    if (mode === 'per_fragment') bkey = f.id;
    else if (mode === 'common_base') bkey = f.highGC ? 'gc' : 'std';
    else {
      const tpl = (f.templateName || '').trim().toLowerCase();
      bkey = (tpl || `__solo_${f.id}`) + '|' + (f.highGC ? 'gc' : 'std');
    }
    if (!buckets.has(bkey)) buckets.set(bkey, []);
    buckets.get(bkey).push(f);
  }

  let idx = 0;
  const groups = [];
  for (const items of buckets.values()) {
    idx += 1;
    const tubes = items.reduce((sum, f) => sum + (f.annealingTemps?.length || 1), 0);
    const mult = r(tubes * excess, 2);
    const pts = items.map(perTube);
    const sample = pts[0];
    const sameFrag = items.length === 1;
    const sameTplVol = pts.every(p => Math.abs(p.template - sample.template) < 1e-6);
    const sharedTpl = mode === 'by_template' && !!(items[0].templateName || '').trim() && sameTplVol;
    const includePrimers = sameFrag;
    const includeTemplate = sharedTpl || (sameFrag && sample.template > 0);

    const maxTpl = Math.max(...pts.map(p => p.template));
    const fixedSum = sample.buffer + sample.dntps + sample.primerF + sample.primerR + sample.polymerase + sample.gcEnhancer;
    const h2oPer = r(Math.max(0, vol - fixedSum - maxTpl), 2);

    // Bench pipetting order: ddH2O first -> Buffer -> dNTPs -> GC -> Primers -> Template -> Q5 Polymerase last (on ice)
    const reagents = [
      { key: 'ddH2O', name: 'ddH2O（先加）', perTube: h2oPer, mix: r(h2oPer * mult, 1) },
      { key: 'buffer', name: '5X Q5 Reaction Buffer', perTube: sample.buffer, mix: r(sample.buffer * mult, 1) },
      { key: 'dntps', name: 'dNTPs (10 mM)', perTube: sample.dntps, mix: r(sample.dntps * mult, 1) },
    ];
    if (sample.gcEnhancer > 0) {
      reagents.push({ key: 'gcEnhancer', name: '5X Q5 High GC Enhancer', perTube: sample.gcEnhancer, mix: r(sample.gcEnhancer * mult, 1) });
    }
    if (includePrimers) {
      reagents.push({ key: 'primerF', name: `${items[0].primerF || 'Forward primer'} (10 µM)`, perTube: sample.primerF, mix: r(sample.primerF * mult, 2) });
      reagents.push({ key: 'primerR', name: `${items[0].primerR || 'Reverse primer'} (10 µM)`, perTube: sample.primerR, mix: r(sample.primerR * mult, 2) });
    }
    if (includeTemplate && sample.template > 0) {
      reagents.push({ key: 'template', name: `Template ${items[0].templateName || items[0].name}`, perTube: sample.template, mix: r(sample.template * mult, 2) });
    }
    reagents.push({ key: 'polymerase', name: 'Q5 DNA Polymerase（冰上最后加）', perTube: sample.polymerase, mix: r(sample.polymerase * mult, 2) });

    const warnings = [];
    items.forEach((f, j) => {
      const pt = pts[j];
      if (pt.template > 0 && pt.template < 0.2) {
        warnings.push(`${f.name} 模板体积 ${pt.template} µL 低于 0.2 µL 移液下限，建议 1:10 稀释后再加。`);
      }
    });

    const aliquotPerTube = r(reagents.reduce((s, x) => s + x.perTube, 0), 2);
    const mixTotal = r(reagents.reduce((s, x) => s + x.mix, 0), 1);

    const postAdd = items.map((f, j) => {
      const pt = pts[j];
      const extraWater = r(maxTpl - pt.template, 2);
      const primerVol = r(pt.primerF + pt.primerR, 2);
      const primerPremixTotal = r(primerVol * f.annealingTemps.length * excess, 1);
      const adds = [];
      if (!includePrimers) {
        if (cfg.premixPrimers) {
          adds.push(`${f.primerF || 'F'}+${f.primerR || 'R'} 预混 ${primerVol} µL/管`);
        } else {
          adds.push(`${f.primerF || 'F'} ${pt.primerF} µL + ${f.primerR || 'R'} ${pt.primerR} µL`);
        }
      }
      if (!includeTemplate && pt.template > 0) {
        adds.push(`模板 ${f.templateName || ''} ${pt.template} µL`);
      }
      if (extraWater > 0.01) {
        adds.push(`补水 ddH2O ${extraWater} µL`);
      }
      return {
        fragment: f,
        tubes: f.annealingTemps.length,
        temps: f.annealingTemps,
        primerF: f.primerF || 'F',
        primerR: f.primerR || 'R',
        primerEachVol: pt.primerF,
        primerVol,
        primerPremixTotal,
        premixPrimers: !!cfg.premixPrimers,
        templateName: f.templateName || 'Template',
        templateVol: pt.template,
        extraWater: extraWater > 0.01 ? extraWater : 0,
        finalVol: r(vol, 1),
        adds,
      };
    });

    const hasPostWater = postAdd.some(pa => pa.extraWater > 0);
    const hasPostTemplate = !includeTemplate && postAdd.some(pa => pa.templateVol > 0);

    const label = sameFrag
      ? items[0].name + (items[0].role === 'backbone_pcr' ? '（载体 PCR）' : '')
      : sharedTpl
        ? `共享模板 ${items[0].templateName}（${items.length} 个目标）`
        : `全批基础 Mastermix #${idx}${items[0].highGC ? '（High GC）' : ''}`;

    groups.push({
      id: `G${idx}`,
      label,
      fragments: items,
      tubes,
      multiplier: mult,
      reactionVol: r(vol, 1),
      includePrimers,
      includeTemplate,
      hasPostTemplate,
      hasPostWater,
      reagents,
      aliquotPerTube,
      mixTotal,
      warnings,
      primerPremixNote: includePrimers && cfg.premixPrimers
        ? `可将 F/R 引物预混后共加 ${r((sample.primerF + sample.primerR) * mult, 1)} µL`
        : '',
      postAdd,
    });
  }
  return groups;
}

export const fmtDuration = sec => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return rem ? `${m}m ${String(rem).padStart(2, '0')}s` : `${m}m`;
};

export const PROGRAM_FIELDS = [
  'initTemp', 'initSec', 'stage1Cycles', 'stage1DenatTemp', 'stage1DenatSec',
  'stage1AnnealSec', 'stage2Cycles', 'stage2DenatTemp', 'stage2DenatSec',
  'extTemp', 'finalExtSec', 'holdTemp',
];

export function computeThermocyclerRuntime(preset, extSec, temps, rampRate = 2.5) {
  const c1 = Number(preset.stage1Cycles) || 0;
  const c2 = Number(preset.stage2Cycles) || 0;
  const holdSec =
    (Number(preset.initSec) || 0)
    + c1 * ((Number(preset.stage1DenatSec) || 0) + (Number(preset.stage1AnnealSec) || 0) + (Number(extSec) || 0))
    + c2 * ((Number(preset.stage2DenatSec) || 0) + (Number(extSec) || 0))
    + (Number(preset.finalExtSec) || 0);
  const midTa = temps?.length ? (Math.min(...temps) + Math.max(...temps)) / 2 : 55;
  let deltaC = Math.abs(Number(preset.initTemp) - 25);
  deltaC += Math.abs(Number(preset.stage1DenatTemp) - Number(preset.initTemp));
  deltaC += c1 * (Math.abs(Number(preset.stage1DenatTemp) - midTa) + Math.abs(Number(preset.extTemp) - midTa));
  if (c1 > 1) deltaC += (c1 - 1) * Math.abs(Number(preset.stage1DenatTemp) - Number(preset.extTemp));
  if (c2 > 0) {
    deltaC += Math.abs(Number(preset.stage2DenatTemp) - Number(preset.extTemp));
    deltaC += c2 * Math.abs(Number(preset.stage2DenatTemp) - Number(preset.extTemp));
    if (c2 > 1) deltaC += (c2 - 1) * Math.abs(Number(preset.stage2DenatTemp) - Number(preset.extTemp));
  }
  const rampSec = Math.round(deltaC / Math.max(0.5, Number(rampRate) || 2.5));
  const estTotalSec = holdSec + rampSec;
  return {
    holdSec,
    rampSec,
    estTotalSec,
    holdLabel: fmtDuration(holdSec),
    rampLabel: `~${Math.max(1, Math.round(rampSec / 60))}m`,
    estLabel: `~${fmtDuration(estTotalSec)}`,
  };
}

export function computeThermocyclerBlocks(plan, mod) {
  const cfg = mod.config;
  const rate = Number(cfg.extRateSecPerKb) || 30;
  const thresh = Number(cfg.groupThresholdSec ?? 25);
  const presets = { ...PCR_PRESETS, ...(cfg.presets || {}) };
  const frags = activePcrTargets(plan);

  const enriched = frags.map(f => {
    const ov = cfg.fragmentOverrides?.[f.id] || {};
    const pid = presets[ov.presetId] ? ov.presetId : (presets[cfg.defaultPreset] ? cfg.defaultPreset : 'gibson_2stage');
    const resolved = { ...presets[pid] };
    for (const k of PROGRAM_FIELDS) {
      if (ov[k] != null && ov[k] !== '') resolved[k] = Number(ov[k]);
    }
    const sig = PROGRAM_FIELDS.map(k => resolved[k]).join('|');
    const autoExtSec = Math.max(10, Math.ceil(((Number(f.lengthBp) || 0) / 1000) * rate / 5) * 5);
    const extSec = ov.extSec != null && ov.extSec !== '' ? Math.round(Number(ov.extSec)) : autoExtSec;
    const customized = Object.keys(ov).length > 0;
    return { fragment: f, preset: resolved, sig, autoExtSec, extSec, customized };
  });

  enriched.sort((a, b) => a.preset.id.localeCompare(b.preset.id) || a.extSec - b.extSec || a.fragment.name.localeCompare(b.fragment.name));

  const blocks = [];
  for (const entry of enriched) {
    const match = blocks.find(b => b.sig === entry.sig && Math.abs(entry.extSec - b.minExtSec) <= thresh);
    if (match) {
      match.items.push(entry);
      match.extSec = Math.max(match.extSec, entry.extSec);
      match.customized = match.customized || entry.customized;
    } else {
      blocks.push({
        id: `TC${blocks.length + 1}`,
        preset: entry.preset,
        sig: entry.sig,
        minExtSec: entry.extSec,
        extSec: entry.extSec,
        customized: entry.customized,
        items: [entry],
      });
    }
  }

  for (const blk of blocks) {
    const temps = [...new Set(blk.items.flatMap(it => it.fragment.annealingTemps))].sort((a, b) => a - b);
    blk.temps = temps;
    blk.runtime = computeThermocyclerRuntime(blk.preset, blk.extSec, temps);
    blk.slots = temps.map(t => ({
      temp: t,
      tubes: blk.items
        .filter(it => it.fragment.annealingTemps.includes(t))
        .map(it => it.fragment),
    }));
  }
  return blocks;
}

export function parseBands(text) {
  return String(text ?? '')
    .split(/[,;/\s]+/)
    .map(s => Math.round(Number(s.trim())))
    .filter(n => Number.isFinite(n) && n >= 1 && n <= 500000)
    .sort((a, b) => b - a);
}

export function computeDiagnosticDigest(plan, mod) {
  const cfg = mod.config;
  const vol = Number(cfg.reactionVol) || 10;
  const targetNg = Number(cfg.targetInputNg) || 300;
  const enzVol = Number(cfg.enzymeVol) || 0.3;
  const enzymes = cfg.diagnosticEnzymes || [];
  const excess = 1 + (Number(cfg.excessPct) || 0) / 100;
  const bufVol = r(vol / 10, 2);
  const enzTotal = r(enzVol * enzymes.length, 2);
  const mmPerTube = r(bufVol + enzTotal, 2);

  const miniMod = plan.modules.find(m => m.type === 'miniprep');
  const candMap = miniMod?.exec?.candidates || {};
  const allowedCts = new Set(cfg.constructIds?.length ? cfg.constructIds : []);
  const rows = [];
  for (const ct of plan.objects.constructs) {
    if (allowedCts.size && !allowedCts.has(ct.id)) continue;
    for (const cand of (candMap[ct.id] || [])) {
      const conc = cand.conc !== '' && cand.conc != null && Number(cand.conc) > 0 ? Number(cand.conc) : null;
      const dnaUl = conc ? r(targetNg / conc, 2) : null;
      const ddH2O = dnaUl != null ? r(Math.max(0, vol - mmPerTube - dnaUl), 2) : null;
      const warnings = [];
      if (dnaUl != null && dnaUl < 0.2) warnings.push('低于 0.2 µL 移液下限');
      if (dnaUl != null && dnaUl + mmPerTube > vol + 1e-9) warnings.push('DNA + Mastermix 超出总体系');
      rows.push({
        key: `${ct.id}:${cand.id}`,
        construct: ct,
        candidate: cand,
        conc,
        dnaUl,
        ddH2O,
        warnings,
      });
    }
  }
  const count = rows.length;
  const mult = count ? r(count * excess, 2) : 0;
  const mastermix = [
    { key: 'buffer', name: cfg.buffer || 'rCutSmart (10X)', perTube: bufVol, mix: r(bufVol * mult, 2) },
    ...enzymes.map((ez, i) => ({ key: `enz_${i}`, name: ez, perTube: enzVol, mix: r(enzVol * mult, 2) })),
  ];
  const warnings = [];
  if (enzTotal > vol * 0.1 + 1e-9) warnings.push('总酶体积超过反应体系 10%，甘油浓度 > 5% 可能有星号活性风险。');
  return {
    count,
    multiplier: mult,
    reactionVol: vol,
    targetInputNg: targetNg,
    masterMixPerTube: mmPerTube,
    masterMixTotal: r(mastermix.reduce((s, x) => s + x.mix, 0), 2),
    mastermix,
    rows,
    warnings,
  };
}

export function applyEmptyLanes(baseLanes, emptyAfter = []) {
  if (!Array.isArray(emptyAfter) || !emptyAfter.length) return baseLanes;
  const counts = new Map();
  for (const id of emptyAfter) {
    if (typeof id === 'string' && id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const out = [];
  for (const lane of baseLanes) {
    out.push(lane);
    const n = counts.get(lane.id) || 0;
    for (let k = 0; k < n; k++) {
      out.push({
        id: `empty:${lane.id}:${k}`,
        afterId: lane.id,
        spacerIndex: k,
        kind: 'empty',
        label: '',
        sub: '',
        bands: [],
      });
    }
  }
  return out;
}

export function computeDiagnosticGelLanes(plan, gelMod) {
  // Find the nearest preceding diagnostic digestion module (or any diagnostic digestion module) for expected band patterns.
  const idx = plan.modules.indexOf(gelMod);
  let digMod = null;
  for (let i = (idx >= 0 ? idx - 1 : plan.modules.length - 1); i >= 0; i--) {
    if (plan.modules[i].type === 'digestion' && plan.modules[i].config?.purpose === 'diagnostic') {
      digMod = plan.modules[i];
      break;
    }
  }
  if (!digMod) digMod = plan.modules.find(m => m.type === 'digestion' && m.config?.purpose === 'diagnostic');
  const expectedMap = digMod?.config?.expectedBands || {};
  const enzSub = (digMod?.config?.diagnosticEnzymes || []).join('+') || 'Digest';

  const miniMod = plan.modules.find(m => m.type === 'miniprep');
  const candMap = miniMod?.exec?.candidates || {};
  const allowedCts = new Set(digMod?.config?.constructIds?.length ? digMod.config.constructIds : []);
  const baseLanes = [{ id: 'ladder', kind: 'ladder', label: 'Marker', sub: '', bands: [] }];
  const entries = [];
  for (const ct of plan.objects.constructs) {
    if (allowedCts.size && !allowedCts.has(ct.id)) continue;
    const expBands = expectedMap[ct.id] || [];
    for (const cand of (candMap[ct.id] || [])) {
      const key = `${ct.id}:${cand.id}`;
      baseLanes.push({
        id: `diag:${key}`,
        kind: 'digest',
        itemId: key,
        constructId: ct.id,
        constructName: ct.name,
        candidateId: cand.id,
        miniModId: miniMod?.id || '',
        label: cand.label || cand.id,
        sub: expBands.length ? ct.name.slice(0, 10) : '待填预期bp',
        screenOk: !!cand.screenOk,
        sentSeq: !!cand.sentSeq,
        bands: expBands.map(bp => ({ bp: Number(bp), primary: true })),
      });
      entries.push({
        laneNum: 0,
        key,
        construct: ct,
        candidate: cand,
        expectedBands: expBands,
        enzymes: enzSub,
      });
    }
  }
  const lanes = applyEmptyLanes(baseLanes, gelMod?.config?.emptyAfter);
  const laneNumByKey = new Map();
  lanes.forEach((ln, i) => {
    if (ln.itemId) laneNumByKey.set(ln.itemId, i + 1);
  });
  for (const e of entries) e.laneNum = laneNumByKey.get(e.key) || 0;
  return { lanes, entries, digMod };
}

export function computeDigestions(plan) {
  return activeDigestBackbones(plan).map(b => {
    const vol = Number(b.reactionVol) || 50;
    const dnaUl = Number(b.stockConc) > 0 ? r(Number(b.targetInputNg) / Number(b.stockConc), 2) : null;
    const bufferUl = r(vol / 10, 2);
    const enzymeUl = r(Number(b.enzymeVol) || 1.0, 2);
    const enzCount = (b.enzymes || []).length;
    const enzTotal = enzymeUl * enzCount;
    const ddH2O = dnaUl != null ? r(Math.max(0, vol - dnaUl - bufferUl - enzTotal), 2) : null;
    const constructs = plan.objects.constructs.filter(c => c.backboneId === b.id).map(c => c.name);
    const warnings = [];
    if (enzTotal > vol * 0.1 + 1e-9) warnings.push('总酶体积超过反应体系 10%，甘油浓度 > 5% 可能有星号活性风险。');
    if (dnaUl != null && dnaUl < 0.2) warnings.push('载体 DNA 体积低于 0.2 µL 移液下限，建议先稀释或提高投入量。');
    if (dnaUl != null && dnaUl + bufferUl + enzTotal > vol + 1e-9) warnings.push('组分体积超过设定总体系，请加大反应总体积或浓缩载体。');
    return { backbone: b, dnaUl, bufferUl, enzymeUl, ddH2O, totalVol: vol, constructs, warnings };
  });
}

export function computeGelLanes(plan, gelMod = null) {
  const concs = gelMod?.exec?.concentrations || {};
  const baseLanes = [{ id: 'ladder', kind: 'ladder', label: 'Marker', sub: '', bands: [] }];
  for (const f of activePcrTargets(plan)) {
    const cutRaw = String(concs[f.id]?.cutFrom || '');
    for (const t of f.annealingTemps) {
      const selected = cutRaw.split(/[,+/;\s]+/).some(tok => tok.replace('°C', '').trim() === String(t));
      baseLanes.push({
        id: `pcr:${f.id}:${t}`,
        kind: f.role === 'backbone_pcr' ? 'digest' : 'pcr',
        itemId: f.id,
        temp: t,
        label: f.name,
        sub: `${t}°C`,
        excised: selected,
        bands: [{ bp: Number(f.lengthBp), primary: true }],
      });
    }
  }
  for (const b of activeDigestBackbones(plan)) {
    const bands = [{ bp: Number(b.lengthBp), primary: true }];
    const stuffer = Number(b.totalPlasmidBp) > Number(b.lengthBp) ? Number(b.totalPlasmidBp) - Number(b.lengthBp) : 0;
    if (stuffer > 0) bands.push({ bp: stuffer, primary: false });
    baseLanes.push({
      id: `dig:${b.id}`,
      kind: 'digest',
      itemId: b.id,
      label: b.name,
      sub: (b.enzymes || []).join('+') || 'Digest',
      excised: !!concs[b.id]?.conc,
      bands,
    });
  }
  return applyEmptyLanes(baseLanes, gelMod?.config?.emptyAfter);
}

export function measuredConcentrations(plan) {
  const map = {};
  for (const mod of plan.modules) {
    if (mod.type !== 'gel_extraction') continue;
    for (const [id, entry] of Object.entries(mod.exec?.concentrations || {})) {
      if (entry?.conc !== '' && entry?.conc != null && Number.isFinite(Number(entry.conc))) {
        map[id] = { conc: Number(entry.conc), raw: String(entry.conc), day: entry.day || null, cutFrom: entry.cutFrom || '' };
      }
    }
  }
  return map;
}

export function computeAssemblies(plan, mod) {
  const cfg = mod.config;
  const concs = measuredConcentrations(plan);
  const bbMap = new Map(plan.objects.backbones.map(b => [b.id, b]));
  const frMap = new Map(plan.objects.fragments.map(f => [f.id, f]));

  return plan.objects.constructs.map(ct => {
    const bb = bbMap.get(ct.backboneId);
    const frags = (ct.fragmentIds || []).map(id => frMap.get(id)).filter(Boolean);
    const method = ct.assemblyMethod || 'gibson';
    const defaults = method === 'gibson' ? cfg.gibson : cfg.ligation;
    const ovCfg = cfg.perConstruct?.[ct.id] || {};
    const totalVol = Number(ovCfg.totalVol ?? defaults.totalVol ?? 10);
    const vectorNg = Number(ovCfg.vectorNg ?? defaults.vectorNg ?? 50);
    const ratio = Number(ovCfg.molarRatio ?? defaults.molarRatio ?? 3);
    const pipetteMin = Number(defaults.pipetteMin ?? 0.2);
    const fixedVol = method === 'gibson'
      ? Number(ovCfg.masterMixVol ?? defaults.masterMixVol ?? 3)
      : r(Number(defaults.bufferVol ?? 1) + Number(defaults.ligaseVol ?? 0.5), 2);
    const available = r(totalVol - fixedVol, 2);

    const parts = [];
    const warnings = [];
    const missing = [];

    if (bb) {
      let bbConc = null;
      let bbSource = '待切胶测浓度';
      if (bb.sourceType === 'ready') {
        bbConc = Number(bb.stockConc) > 0 ? Number(bb.stockConc) : null;
        bbSource = bbConc ? '现成库存' : '待填库存浓度';
      } else if (concs[bb.id]) {
        bbConc = concs[bb.id].conc;
        bbSource = concs[bb.id].day ? `回收实测 (${concs[bb.id].day})` : '回收实测';
      }
      const volUl = bbConc && bbConc > 0 ? r(vectorNg / bbConc, 2) : null;
      if (volUl == null) missing.push(bb.name);
      else if (volUl < pipetteMin) warnings.push(`${bb.name} 计算体积 ${volUl} µL 低于 ${pipetteMin} µL 移液下限。`);
      parts.push({
        id: bb.id,
        role: 'backbone',
        name: bb.name,
        lengthBp: Number(bb.lengthBp),
        conc: bbConc,
        concSource: bbSource,
        reqMassNg: r(vectorNg, 2),
        volUl,
      });
    }

    for (const f of frags) {
      const reqMassNg = bb ? r(vectorNg * (Number(f.lengthBp) / Number(bb.lengthBp)) * ratio, 2) : 0;
      const rec = concs[f.id];
      const fConc = rec ? rec.conc : null;
      const volUl = fConc && fConc > 0 ? r(reqMassNg / fConc, 2) : null;
      if (volUl == null) missing.push(f.name);
      else if (volUl < pipetteMin) warnings.push(`${f.name} 计算体积 ${volUl} µL 低于 ${pipetteMin} µL 移液下限。`);
      parts.push({
        id: f.id,
        role: 'fragment',
        name: f.name,
        lengthBp: Number(f.lengthBp),
        conc: fConc,
        concSource: rec ? (rec.day ? `回收实测 (${rec.day})` : '回收实测') : '待切胶测浓度',
        reqMassNg,
        volUl,
      });
    }

    const totalInsertBp = frags.reduce((s, f) => s + Number(f.lengthBp), 0);
    const wholePlasmidBp = (bb ? Number(bb.lengthBp) : 0) + totalInsertBp;
    const vectorPmol = bb ? r((vectorNg * 1000) / (Number(bb.lengthBp) * 650), 4) : 0;
    const totalInsertNg = r(parts.filter(p => p.role === 'fragment').reduce((s, p) => s + p.reqMassNg, 0), 2);
    const knownDnaVol = r(parts.reduce((s, p) => s + (p.volUl ?? 0), 0), 2);
    const overflow = !missing.length && knownDnaVol > available + 1e-9;

    let ddH2O = null;
    let actualTotalVol = null;
    let scaledVectorNg = null;
    if (!missing.length) {
      if (overflow) {
        ddH2O = 0;
        actualTotalVol = r(fixedVol + knownDnaVol, 2);
        scaledVectorNg = r((vectorNg * available) / knownDnaVol, 1);
        warnings.push(`DNA 总量 ${knownDnaVol} µL 超过可用空间 ${available} µL：按习惯零补水（实际总体系 ${actualTotalVol} µL），或可一键下调载体至 ${scaledVectorNg} ng 维持 ${totalVol} µL。`);
      } else {
        ddH2O = r(available - knownDnaVol, 2);
        actualTotalVol = r(totalVol, 2);
      }
    }

    const pieces = parts.length;
    const incubation = method === 'gibson'
      ? (pieces <= 3 ? '50°C 温育 15 min' : '50°C 温育 60 min（可延长至 4 h，勿过夜）')
      : '室温 10 min（或 16°C 过夜）';

    // Compute override-adjusted actual water & total when the user tweaks any pipetted volume
    const ovMap = mod.exec?.overrides || {};
    let hasOverrides = false;
    let actualDnaVol = 0;
    for (const p of parts) {
      const ovRaw = ovMap[`${ct.id}:${p.id}`];
      const ovNum = ovRaw !== undefined && ovRaw !== '' && Number.isFinite(Number(ovRaw)) ? Number(ovRaw) : null;
      if (ovNum != null) {
        hasOverrides = true;
        actualDnaVol += ovNum;
      } else if (p.volUl != null) {
        actualDnaVol += p.volUl;
      }
    }
    actualDnaVol = r(actualDnaVol, 2);
    const actualH2O = !missing.length && hasOverrides ? r(Math.max(0, available - actualDnaVol), 2) : ddH2O;
    const actualTotalWithOverrides = !missing.length && hasOverrides ? r(fixedVol + actualDnaVol + actualH2O, 2) : actualTotalVol;

    return {
      construct: ct,
      method,
      totalVol,
      fixedVol,
      available,
      vectorNg,
      molarRatio: ratio,
      vectorPmol,
      totalInsertBp,
      totalInsertNg,
      wholePlasmidBp,
      parts,
      knownDnaVol,
      ddH2O,
      actualTotalVol,
      hasOverrides,
      actualDnaVol,
      actualH2O,
      actualTotalWithOverrides,
      overflow,
      scaledVectorNg,
      missing,
      warnings,
      incubation,
      bufferVol: defaults.bufferVol ?? 1,
      ligaseVol: defaults.ligaseVol ?? 0.5,
    };
  });
}

export function constructProgress(plan) {
  const mods = plan.modules;
  return plan.objects.constructs.map(ct => {
    let total = 0;
    let done = 0;
    let currentStage = '计划中';
    for (const m of mods) {
      const doneMap = m.exec?.done || {};
      if (m.type === 'pcr_setup') {
        const groups = computePcrGroups(plan, m).filter(g => g.fragments.some(f => ct.fragmentIds.includes(f.id)));
        if (groups.length) {
          total += 1;
          if (groups.every(g => doneMap[g.id])) done += 1;
          else if (currentStage === '计划中') currentStage = 'PCR 配液';
        }
      } else if (m.type === 'thermocycler') {
        const blocks = computeThermocyclerBlocks(plan, m).filter(b => b.items.some(it => ct.fragmentIds.includes(it.fragment.id)));
        if (blocks.length) {
          total += 1;
          if (blocks.every(b => doneMap[b.id])) done += 1;
          else if (currentStage === '计划中') currentStage = 'PCR 扩增';
        }
      } else if (m.type === 'digestion' && m.config.purpose === 'backbone') {
        const bb = plan.objects.backbones.find(b => b.id === ct.backboneId);
        if (bb?.sourceType === 'digest') {
          total += 1;
          if (doneMap[bb.id]) done += 1;
          else if (currentStage === '计划中') currentStage = '载体酶切';
        }
      } else if (m.type === 'digestion' && m.config.purpose === 'diagnostic') {
        const diag = computeDiagnosticDigest(plan, m);
        const ctRows = diag.rows.filter(r => r.construct.id === ct.id);
        if (ctRows.length) {
          total += 1;
          if (ctRows.every(r => doneMap[r.key])) done += 1;
          else if (currentStage === '计划中') currentStage = '诊断酶切验证';
        }
      } else if (m.type === 'gel_extraction' && m.config.purpose === 'diagnostic') {
        total += 1;
        if (doneMap[ct.id]) done += 1;
        else if (currentStage === '计划中') currentStage = '鉴定电泳初筛';
      } else if (m.type === 'gel_extraction') {
        const needed = [...ct.fragmentIds];
        const bb = plan.objects.backbones.find(b => b.id === ct.backboneId);
        if (bb?.sourceType === 'digest') needed.unshift(bb.id);
        if (needed.length) {
          total += 1;
          if (needed.every(id => doneMap[id])) done += 1;
          else if (currentStage === '计划中') currentStage = '电泳与切胶回收';
        }
      } else if (['assembly', 'transformation', 'miniprep', 'sequencing'].includes(m.type)) {
        total += 1;
        if (doneMap[ct.id]) done += 1;
        else if (currentStage === '计划中') currentStage = MODULE_META[m.type].label;
      } else if (m.type === 'midiprep' && ct.needsMidiprep) {
        total += 1;
        if (doneMap[ct.id]) done += 1;
        else if (currentStage === '计划中') currentStage = 'Midiprep';
      }
    }
    const finished = ct.seqStatus === 'confirmed' && ct.sufficientForUse;
    if (finished) currentStage = '已收尾（序列确认且够用）';
    else if (ct.seqStatus === 'awaiting') currentStage = '等待测序报告';
    else if (ct.seqStatus === 'received_pending') currentStage = '报告已收，待核对';
    else if (ct.seqStatus === 'confirmed' && !ct.sufficientForUse) currentStage = ct.needsMidiprep ? '序列已确认 · 待 Midiprep' : '序列已确认 · 待确认够用';
    return { construct: ct, done, total, currentStage, finished };
  });
}
