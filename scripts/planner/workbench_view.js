// Modular Executable Experiment Workbench views (Draft Editor, Bench Execution, Original Snapshot, Today & Trace).
import {h,join,button,ordinal} from './html.js';
import {
  MODULE_META, PCR_PRESETS, fmtSec, activeFragments, activePcrTargets, activeDigestBackbones,
  activeReadyBackbones, constructWholeLengthBp, computePcrGroups, computeThermocyclerBlocks,
  computeDigestions, computeDiagnosticDigest, computeGelLanes, computeDiagnosticGelLanes,
  computeAssemblies, constructProgress, measuredConcentrations,
} from './workbench_engine.js';
import {PALETTE_ITEMS, UNIVERSAL_BRICKS} from './workbench_sample.js';
import {renderThermocyclerProfile} from './workbench_gel.js';
import {renderGelStudioShell} from './workbench_photo.js';

const checked = on => on ? 'checked' : '';
const pill = (text, kind = '') => `<span class="pill${kind ? ' ' + kind : ''}">${h(text)}</span>`;
const go = (route, label, kind = '') => `<button class="${kind}" data-go="${route}">${label}</button>`;

function renderConstructBar(plan, c) {
  const bb = plan.objects.backbones.find(b => b.id === c.backboneId);
  const frMap = new Map(plan.objects.fragments.map(f => [f.id, f]));
  const frags = (c.fragmentIds || []).map(id => frMap.get(id)).filter(Boolean);
  const totalBp = constructWholeLengthBp(plan, c);
  const sharedIds = new Set();
  for (const f of frags) {
    if (plan.objects.constructs.filter(x => (x.fragmentIds || []).includes(f.id)).length > 1) sharedIds.add(f.id);
  }
  if (!bb && !frags.length) return '';
  return `<div class="wb-asm-strip" aria-label="构建体组装结构示意">
    ${bb ? `<span class="asm-seg seg-bb">${h(bb.name)} <small>${bb.lengthBp} bp</small></span>` : '<span class="asm-seg seg-miss">未选载体</span>'}
    ${join(frags, f => `<span class="asm-plus">+</span><span class="asm-seg seg-fr${sharedIds.has(f.id) ? ' seg-shared' : ''}">${h(f.name)} <small>${f.lengthBp} bp${sharedIds.has(f.id) ? ' · 共用' : ''}</small></span>`)}
    <span class="asm-total">= <b>${totalBp.toLocaleString('en-US')} bp</b></span>
  </div>`;
}

function renderObjectsEditor(plan, readonly, activeTab = 'constructs') {
  const {constructs, backbones, fragments} = plan.objects;
  const tab = ['constructs', 'backbones', 'fragments'].includes(activeTab) ? activeTab : 'constructs';

  const constructsHtml = `<div class="wb-obj-pane">
    <div class="line"><small>每个目标构建体绑定一个载体与任意数量的片段；勾选相同片段自动去重扩增。</small>${readonly ? '' : button('wb-add-construct', '＋ 添加构建体', 'soft')}</div>
    ${join(constructs, c => `
      <div class="wb-card" data-wb-construct="${c.id}">
        ${renderConstructBar(plan, c)}
        <div class="wb-grid-4">
          <label>构建体名称<input data-wb-c="name" value="${h(c.name)}" ${readonly ? 'readonly' : ''} placeholder="Construct name"></label>
          <label>设计版本<input data-wb-c="designLabel" value="${h(c.designLabel)}" ${readonly ? 'readonly' : ''} placeholder="v1"></label>
          <label>组装方式<select data-wb-c="assemblyMethod" ${readonly ? 'disabled' : ''}>
            <option value="gibson" ${c.assemblyMethod === 'gibson' ? 'selected' : ''}>Gibson Assembly</option>
            <option value="ligation" ${c.assemblyMethod === 'ligation' ? 'selected' : ''}>T4 Ligation</option>
          </select></label>
          <label>载体 Backbone<select data-wb-c="backboneId" ${readonly ? 'disabled' : ''}>
            <option value="">请选择载体…</option>
            ${join(backbones, b => `<option value="${b.id}" ${c.backboneId === b.id ? 'selected' : ''}>${h(b.name)} (${b.lengthBp} bp)</option>`)}
          </select></label>
        </div>
        <div class="wb-grid-3 lower-sm">
          <label>SnapGene 文件（选填）<input data-wb-c="designFile" value="${h(c.designFile)}" ${readonly ? 'readonly' : ''} placeholder="路径或文件名 .dna"></label>
          <label>抗性板<input data-wb-c="antibiotic" value="${h(c.antibiotic)}" ${readonly ? 'readonly' : ''} placeholder="Ampicillin"></label>
          <div class="tools end">
            <label class="check"><input type="checkbox" data-wb-c="needsMidiprep" ${checked(c.needsMidiprep)} ${readonly ? 'disabled' : ''}>需 Midiprep</label>
            ${readonly ? '' : button('wb-del-construct', '移除', 'quiet', `data-id="${c.id}"`)}
          </div>
        </div>
        <div class="wb-frag-picks">
          <small>包含片段（多构建体可勾选共用同一片段）：</small>
          <div class="tools">${join(fragments, f => `
            <label class="chip-check"><input type="checkbox" data-wb-cfrag="${f.id}" ${checked(c.fragmentIds.includes(f.id))} ${readonly ? 'disabled' : ''}>
              ${h(f.name)} <small>${f.lengthBp} bp</small></label>`) || '<small>请先在「PCR 片段」标签页添加片段</small>'}</div>
        </div>
      </div>`)}
  </div>`;

  const backbonesHtml = `<div class="wb-obj-pane">
    <div class="line"><small>支持限制性内切酶切、现成预切库存（直通组装）或 PCR 线性化（自动并入 PCR 与回收流程）。</small>${readonly ? '' : button('wb-add-backbone', '＋ 添加载体', 'soft')}</div>
    ${join(backbones, b => `
      <div class="wb-card" data-wb-backbone="${b.id}">
        <div class="wb-grid-4">
          <label>载体名称<input data-wb-b="name" value="${h(b.name)}" ${readonly ? 'readonly' : ''}></label>
          <label>制备方式<select data-wb-b="sourceType" ${readonly ? 'disabled' : ''}>
            <option value="digest" ${b.sourceType === 'digest' ? 'selected' : ''}>限制性内切酶切</option>
            <option value="ready" ${b.sourceType === 'ready' ? 'selected' : ''}>现成预切库存</option>
            <option value="pcr" ${b.sourceType === 'pcr' ? 'selected' : ''}>PCR 线性化</option>
          </select></label>
          <label>线性骨架长度 (bp)<input type="number" min="1" data-wb-b="lengthBp" value="${b.lengthBp}" ${readonly ? 'readonly' : ''}></label>
          <label>库存浓度 (ng/µL)<input type="number" min="0" step="any" data-wb-b="stockConc" value="${b.stockConc}" ${readonly ? 'readonly' : ''}></label>
        </div>
        ${b.sourceType === 'digest' ? `<div class="wb-grid-4 lower-sm">
          <label>内切酶（逗号分隔）<input data-wb-b="enzymes" value="${h((b.enzymes || []).join(', '))}" ${readonly ? 'readonly' : ''} placeholder="EcoRI-HF, AgeI-HF"></label>
          <label>酶切投入量 (ng)<input type="number" min="1" data-wb-b="targetInputNg" value="${b.targetInputNg}" ${readonly ? 'readonly' : ''}></label>
          <label>总体系 (µL)<input type="number" min="10" data-wb-b="reactionVol" value="${b.reactionVol}" ${readonly ? 'readonly' : ''}></label>
          <label>未切质粒全长 (bp，选填)<input type="number" min="0" data-wb-b="totalPlasmidBp" value="${b.totalPlasmidBp || ''}" ${readonly ? 'readonly' : ''} placeholder="用于模拟胶图副带"></label>
        </div>` : b.sourceType === 'pcr' ? `<div class="wb-grid-4 lower-sm">
          <label>Forward 引物<input data-wb-b="primerF" value="${h(b.primerF || '')}" ${readonly ? 'readonly' : ''} placeholder="O201"></label>
          <label>Reverse 引物<input data-wb-b="primerR" value="${h(b.primerR || '')}" ${readonly ? 'readonly' : ''} placeholder="O202"></label>
          <label>退火温度 °C（逗号分隔）<input data-wb-b="annealingTemps" value="${h((b.annealingTemps || [54, 58]).join(', '))}" ${readonly ? 'readonly' : ''} placeholder="54, 58"></label>
          <label class="check end-check"><input type="checkbox" data-wb-b="highGC" ${checked(b.highGC)} ${readonly ? 'disabled' : ''}>GC Enhancer</label>
        </div>` : '<small class="lower-sm">现成库存载体将跳过酶切与电泳，直接按上方库存浓度参与组装计算。</small>'}
        ${readonly ? '' : `<div class="tools end lower-sm">${button('wb-del-backbone', '移除载体', 'quiet', `data-id="${b.id}"`)}</div>`}
      </div>`)}
  </div>`;

  const fragmentsHtml = `<div class="wb-obj-pane">
    <div class="line"><small>一次填写片段长度、模板与退火温度，自动联动 PCR 管数、延伸时间、模拟胶图与组装摩尔比。</small>${readonly ? '' : button('wb-add-fragment', '＋ 添加片段', 'soft')}</div>
    ${join(fragments, f => `
      <div class="wb-card" data-wb-fragment="${f.id}">
        <div class="wb-grid-4">
          <label>片段名称<input data-wb-f="name" value="${h(f.name)}" ${readonly ? 'readonly' : ''}></label>
          <label>片段长度 (bp)<input type="number" min="1" data-wb-f="lengthBp" value="${f.lengthBp}" ${readonly ? 'readonly' : ''}></label>
          <label>模板名称<input data-wb-f="templateName" value="${h(f.templateName)}" ${readonly ? 'readonly' : ''} placeholder="如 pT-101"></label>
          <label>退火温度 °C（逗号分隔 → ${f.annealingTemps.length} 管）<input data-wb-f="annealingTemps" value="${h(f.annealingTemps.join(', '))}" ${readonly ? 'readonly' : ''} placeholder="52, 56"></label>
        </div>
        <div class="wb-grid-5 lower-sm">
          <label>模板浓度 (ng/µL)<input type="number" min="0" step="any" data-wb-f="templateConc" value="${f.templateConc}" ${readonly ? 'readonly' : ''}></label>
          <label>单管模板量 (ng)<input type="number" min="0" step="any" data-wb-f="templateInputNg" value="${f.templateInputNg}" ${readonly ? 'readonly' : ''}></label>
          <label>Forward 引物<input data-wb-f="primerF" value="${h(f.primerF)}" ${readonly ? 'readonly' : ''}></label>
          <label>Reverse 引物<input data-wb-f="primerR" value="${h(f.primerR)}" ${readonly ? 'readonly' : ''}></label>
          <div class="tools end">
            <label class="check"><input type="checkbox" data-wb-f="highGC" ${checked(f.highGC)} ${readonly ? 'disabled' : ''}>GC Enhancer</label>
            ${readonly ? '' : button('wb-del-fragment', '移除', 'quiet', `data-id="${f.id}"`)}
          </div>
        </div>
      </div>`)}
  </div>`;

  const tabsBar = `<div class="seg seg-tabs" role="tablist" aria-label="设计对象分类">
    <button type="button" data-act="wb-obj-tab" data-tab="constructs" ${tab === 'constructs' ? 'aria-current="page"' : ''}>目标构建体 (${constructs.length})</button>
    <button type="button" data-act="wb-obj-tab" data-tab="backbones" ${tab === 'backbones' ? 'aria-current="page"' : ''}>载体骨架 (${backbones.length})</button>
    <button type="button" data-act="wb-obj-tab" data-tab="fragments" ${tab === 'fragments' ? 'aria-current="page"' : ''}>PCR 片段 (${fragments.length})</button>
  </div>`;
  const pane = tab === 'backbones' ? backbonesHtml : tab === 'fragments' ? fragmentsHtml : constructsHtml;

  if (readonly) {
    return `<details class="panel"><summary>查看本批设计对象（${constructs.length} 构建体 · ${backbones.length} 载体 · ${fragments.length} 片段）</summary>
      <div class="lower-sm">${tabsBar}${pane}</div></details>`;
  }
  return `<section class="panel wb-objects">
    <div class="line wb-obj-top"><div><h2>本批设计输入（单源定义）</h2><small>改一次名称或长度，下方全部模块自动同步。</small></div>${tabsBar}</div>
    ${pane}
  </section>`;
}

function renderPcrSetup(plan, mod, mode) {
  const groups = computePcrGroups(plan, mod);
  const cfg = mod.config;
  const ex = mod.exec || { overrides: {}, done: {} };
  const isDraft = mode === 'draft';
  const isExec = mode === 'execute';
  return `
    <div class="wb-bar">
      <label>Mastermix 策略<select data-wb-mcfg="mixMode" ${mode === 'original' ? 'disabled' : ''}>
        <option value="by_template" ${cfg.mixMode === 'by_template' ? 'selected' : ''}>按共享模板智能合配</option>
        <option value="common_base" ${cfg.mixMode === 'common_base' ? 'selected' : ''}>全批公共基础液</option>
        <option value="per_fragment" ${cfg.mixMode === 'per_fragment' ? 'selected' : ''}>逐片段独立配制</option>
      </select></label>
      <label>单管体积 (µL)<select data-wb-mcfg="reactionVol" ${mode === 'original' ? 'disabled' : ''}>
        <option value="50" ${Number(cfg.reactionVol) === 50 ? 'selected' : ''}>50 µL</option>
        <option value="25" ${Number(cfg.reactionVol) === 25 ? 'selected' : ''}>25 µL</option>
      </select></label>
      <label>移液余量 (%)<input type="number" min="0" max="50" step="5" data-wb-mcfg="excessPct" value="${cfg.excessPct}" ${mode === 'original' ? 'readonly' : ''}></label>
      <label class="check"><input type="checkbox" data-wb-mcfg="premixPrimers" ${checked(cfg.premixPrimers)} ${mode === 'original' ? 'disabled' : ''}>提示 F/R 引物预混</label>
    </div>
    ${cfg.dilutionHint ? `<p class="wb-tip">操作提示：${h(cfg.dilutionHint)}</p>` : ''}
    ${groups.length ? join(groups, g => {
      const doneDay = ex.done?.[g.id];
      return `<div class="wb-subcard${doneDay ? ' done-card' : ''}">
        <div class="line">
          <div><b>${h(g.label)}</b> <small>${g.tubes} 管 · Mastermix 按 ${g.multiplier}× 配制 · 每管分装 ${g.aliquotPerTube} µL</small></div>
          ${isExec ? `<label class="check"><input type="checkbox" data-wb-done="${g.id}" ${checked(doneDay)}>${doneDay ? '已完成 · ' + doneDay : '确认配液完成'}</label>`
            : isDraft ? '' : pill(doneDay ? '已完成 · ' + doneDay : '待确认', !doneDay ? 'neutral' : '')}
        </div>
        ${join(g.warnings || [], w => `<div class="wb-warn">⚠ ${h(w)}</div>`)}
        <div class="table-wrap"><table class="wb-table">
          <thead><tr><th>组分</th><th class="num-col">单管 (µL)</th><th class="num-col">Mastermix (${g.multiplier}×, µL)</th>${isExec ? '<th class="num-col">实加微调 (µL)</th>' : ''}</tr></thead>
          <tbody>
            ${join(g.reagents, rg => {
              const ovKey = `${g.id}:${rg.key}`;
              const ov = ex.overrides?.[ovKey] || '';
              return `<tr>
                <td>${h(rg.name)}</td>
                <td class="num-col">${rg.perTube}</td>
                <td class="num-col"><b>${rg.mix}</b></td>
                ${isExec ? `<td class="num-col"><input class="ov-input${ov ? ' overridden' : ''}" inputmode="decimal" data-wb-ov="${ovKey}" value="${h(ov)}" placeholder="${rg.mix}"></td>` : ''}
              </tr>`;
            })}
            <tr class="total-row"><td><b>Total Mastermix</b></td><td class="num-col"><b>${g.aliquotPerTube}</b></td><td class="num-col"><b>${g.mixTotal}</b></td>${isExec ? '<td></td>' : ''}</tr>
          </tbody>
        </table></div>
        ${g.primerPremixNote ? `<p class="wb-note">${h(g.primerPremixNote)}</p>` : ''}
        <div class="wb-aliquot-box">
          <div class="line wb-aliquot-head">
            <b>Step 2 · 分装与单管补加</b>
            <small>每管先分装 <b>${g.aliquotPerTube} µL</b> Mastermix → 单管终体积 <b>${g.reactionVol} µL</b></small>
          </div>
          ${g.includePrimers && !g.hasPostTemplate && !g.hasPostWater
            ? `<div class="wb-aliquot-direct">
                <span>Mastermix 已含全部组分，直接均分至 <b>${g.tubes} 管</b>（每管 <b>${g.aliquotPerTube} µL</b>）：</span>
                <span class="tools">${join(g.postAdd[0].temps, t => `<span class="temp-pill">${t}°C</span>`)}</span>
              </div>`
            : `<div class="table-wrap"><table class="wb-table aliquot-table">
                <thead><tr>
                  <th>目标片段</th>
                  <th>分装管 / 退火温度</th>
                  <th class="num-col">Mastermix</th>
                  ${!g.includePrimers ? '<th>单管加引物 (10 µM)</th>' : ''}
                  ${g.hasPostTemplate ? '<th>单管加模板</th>' : ''}
                  ${g.hasPostWater ? '<th class="num-col">单管补水</th>' : ''}
                  <th class="num-col">终体积</th>
                </tr></thead>
                <tbody>
                  ${join(g.postAdd, pa => `<tr>
                    <td><b>${h(pa.fragment.name)}</b> <small>${pa.fragment.lengthBp} bp</small></td>
                    <td><span class="tools temp-list">${join(pa.temps, t => `<span class="temp-pill">${t}°C</span>`)}<small>${pa.tubes} 管</small></span></td>
                    <td class="num-col"><b>${g.aliquotPerTube} µL</b></td>
                    ${!g.includePrimers ? `<td>${pa.premixPrimers
                      ? `<div><b>${pa.primerVol} µL</b> <small>F+R 预混</small></div><small class="aliquot-sub">${h(pa.primerF)} + ${h(pa.primerR)}（共配 ${pa.primerPremixTotal} µL）</small>`
                      : `<div><b>${pa.primerEachVol} + ${pa.primerEachVol} µL</b></div><small class="aliquot-sub">${h(pa.primerF)} / ${h(pa.primerR)}</small>`}</td>` : ''}
                    ${g.hasPostTemplate ? `<td><div><b>${pa.templateVol} µL</b></div><small class="aliquot-sub">${h(pa.templateName)}</small></td>` : ''}
                    ${g.hasPostWater ? `<td class="num-col">${pa.extraWater ? `<b>+${pa.extraWater} µL</b>` : '<small>—</small>'}</td>` : ''}
                    <td class="num-col"><b>${pa.finalVol} µL</b></td>
                  </tr>`)}
                </tbody>
              </table></div>`}
        </div>
      </div>`;
    }) : '<p class="empty">暂无待扩增片段，请先在顶部设计输入中添加片段并关联构建体。</p>'}`;
}

function renderThermocycler(plan, mod, mode, ui = {}) {
  const blocks = computeThermocyclerBlocks(plan, mod);
  const cfg = mod.config;
  const presets = { ...PCR_PRESETS, ...(cfg.presets || {}) };
  const ex = mod.exec || { done: {} };
  const isExec = mode === 'execute';
  const ro = mode === 'original';
  const frags = activePcrTargets(plan);
  const openEditors = ui.openTcEditors || new Set();

  return `
    <div class="line tc-topbar">
      <small>已按片段长度自动分为 <b>${blocks.length} 台 PCR 仪</b>（延伸 ${cfg.extRateSecPerKb} s/kb · 同机合并阈值 ${cfg.groupThresholdSec}s）</small>
      ${ro ? '' : `<details class="tc-global-cfg"><summary>⚙ 分机规则与按片段设定</summary>
        <div class="wb-bar lower-sm">
          <label>默认程序预设<select data-wb-mcfg="defaultPreset">
            ${join(Object.values(presets), p => `<option value="${p.id}" ${cfg.defaultPreset === p.id ? 'selected' : ''}>${h(p.name)}</option>`)}
          </select></label>
          <label>延伸速度 (s/kb)<input type="number" min="10" max="120" data-wb-mcfg="extRateSecPerKb" value="${cfg.extRateSecPerKb}"></label>
          <label>同机合并阈值 (s)<input type="number" min="0" max="600" data-wb-mcfg="groupThresholdSec" value="${cfg.groupThresholdSec}"></label>
        </div>
        ${frags.length ? `<div class="wb-ov-list">${join(frags, f => {
          const ov = cfg.fragmentOverrides?.[f.id] || {};
          const autoSec = Math.max(10, Math.ceil(((Number(f.lengthBp) || 0) / 1000) * (Number(cfg.extRateSecPerKb) || 30) / 5) * 5);
          return `<div class="wb-ov-row">
            <span><b>${h(f.name)}</b> <small>${f.lengthBp} bp · 自动 ${fmtSec(autoSec)}</small></span>
            <select data-wb-tc-preset="${f.id}">
              ${join(Object.values(presets), p => `<option value="${p.id}" ${(ov.presetId || cfg.defaultPreset) === p.id ? 'selected' : ''}>${h(p.name)}</option>`)}
            </select>
            <input type="number" min="5" max="1800" data-wb-tc-ext="${f.id}" value="${ov.extSec ?? ''}" placeholder="自动 ${autoSec}s">
          </div>`;
        })}</div>` : ''}
      </details>`}
    </div>
    ${blocks.length ? join(blocks, blk => {
      const p = blk.preset;
      const rt = blk.runtime;
      const doneDay = ex.done?.[blk.id];
      const tempLabel = blk.temps.map(t => `${t}°C`).join(' / ');
      const fids = blk.items.map(it => it.fragment.id).join(',');
      const editKey = `${mod.id}:${fids}`;
      const editing = !ro && openEditors.has(editKey);
      const hasS2 = Number(p.stage2Cycles) > 0;
      const cycleTag = hasS2 ? `两段式 ${p.stage1Cycles}+${p.stage2Cycles} 轮` : `一步常规 ${p.stage1Cycles} 轮`;
      const fragSummary = join(blk.items, (it, i) => (i ? '、' : '') + `${h(it.fragment.name)} (${it.fragment.lengthBp} bp)`);

      const numIn = (field, val, min, max, step = 1) =>
        `<input class="tc-num" type="number" min="${min}" max="${max}" step="${step}" data-wb-tc-blk="${fids}:${field}" value="${val}">`;
      const secIn = (field, val) =>
        `<span class="tc-sec-cell"><input class="tc-num" type="number" min="0" max="1800" step="5" data-wb-tc-blk="${fids}:${field}" value="${val}" aria-label="${field} 秒数"><small>${fmtSec(val)}</small></span>`;

      return `<div class="wb-subcard tc-machine${doneDay ? ' done-card' : ''}">
        <div class="line tc-mhead">
          <div>
            <div class="tools">
              <span class="tc-badge">${blk.id}</span>
              <b>${fragSummary}</b>
              ${pill(cycleTag, 'neutral')}
            </div>
            <small class="tc-msub">延伸 <b>${fmtSec(blk.extSec)}</b> · 退火 <b>${h(tempLabel)}</b> · 恒温 ${rt.holdLabel} + 爬坡 ${rt.rampLabel}</small>
          </div>
          <div class="tools">
            <span class="tc-eta">⏱ 预计 ${rt.estLabel}</span>
            ${ro ? '' : button('wb-tc-edit-toggle', editing ? '收起编辑' : '✎ 编辑程序', editing ? 'soft' : 'quiet', `data-tckey="${editKey}"`)}
            ${isExec ? `<label class="check"><input type="checkbox" data-wb-done="${blk.id}" ${checked(doneDay)}>${doneDay ? '已跑完 · ' + doneDay : '确认跑完'}</label>` : ''}
          </div>
        </div>

        <div class="tc-chart-scroll">${renderThermocyclerProfile(blk)}</div>

        <div class="tc-slots-bar">
          <span class="tc-slots-label">梯度摆管：</span>
          <div class="tc-slots-list">${join(blk.slots, slot => `
            <div class="tc-slot-pill">
              <b>${slot.temp}°C</b>
              <span>${join(slot.tubes, (f, i) => (i ? ' · ' : '') + h(f.name))}</span>
            </div>`)}</div>
        </div>

        ${editing ? `<div class="tc-editor">
          <div class="line tc-ed-top">
            <div class="tools">
              <small>快速预设：</small>
              <div class="seg seg-sm">
                ${join(Object.values(presets), pr => `<button type="button" data-act="wb-tc-pick-preset" data-mod="${mod.id}" data-fids="${fids}" data-pid="${pr.id}" ${p.id === pr.id ? 'aria-current="page"' : ''}>${h(pr.name)}</button>`)}
              </div>
            </div>
            ${blk.customized ? button('wb-tc-reset', '恢复自动推算', 'quiet', `data-mod="${mod.id}" data-fids="${fids}"`) : ''}
          </div>

          <div class="tc-stage-grid">
            <div class="tc-stage-card">
              <div class="tc-stage-title">起始与终末</div>
              <div class="tc-fields">
                <label>初始变性 (°C / 秒)<span class="tc-pair">${numIn('initTemp', p.initTemp, 80, 100, 0.5)}${secIn('initSec', p.initSec)}</span></label>
                <label>终延伸 (°C / 秒)<span class="tc-pair"><span class="tc-static">${p.extTemp}°C</span>${secIn('finalExtSec', p.finalExtSec)}</span></label>
                <label>保温 Hold (°C)<span class="tc-pair">${numIn('holdTemp', p.holdTemp, 4, 25, 1)}<small>∞</small></span></label>
              </div>
            </div>

            <div class="tc-stage-card tc-stage-s1">
              <div class="line tc-stage-title"><span>Stage 1 · 三步循环</span><span class="tc-pair">× ${numIn('stage1Cycles', p.stage1Cycles, 1, 50, 1)} <small>轮</small></span></div>
              <div class="tc-fields">
                <label>变性 (°C / 秒)<span class="tc-pair">${numIn('stage1DenatTemp', p.stage1DenatTemp, 80, 100, 0.5)}${secIn('stage1DenatSec', p.stage1DenatSec)}</span></label>
                <label>梯度退火 (${h(tempLabel)})<span class="tc-pair">${secIn('stage1AnnealSec', p.stage1AnnealSec)}</span></label>
                <label>延伸 (°C / 秒)<span class="tc-pair">${numIn('extTemp', p.extTemp, 50, 80, 0.5)}${secIn('extSec', blk.extSec)}</span></label>
              </div>
            </div>

            <div class="tc-stage-card tc-stage-s2${hasS2 ? '' : ' is-off'}">
              <div class="line tc-stage-title"><span>Stage 2 · 两步循环</span><span class="tc-pair">× ${numIn('stage2Cycles', p.stage2Cycles, 0, 50, 1)} <small>轮（0=关闭）</small></span></div>
              ${hasS2 ? `<div class="tc-fields">
                <label>变性 (°C / 秒)<span class="tc-pair">${numIn('stage2DenatTemp', p.stage2DenatTemp, 80, 100, 0.5)}${secIn('stage2DenatSec', p.stage2DenatSec)}</span></label>
                <label>退火+延伸（同步 Stage 1）<span class="tc-pair"><span class="tc-static">${p.extTemp}°C · ${fmtSec(blk.extSec)}</span></span></label>
              </div>` : '<small class="tc-off-note">当前为一步常规三步 PCR；将上方循环数设为大于 0 即可开启两段式循环。</small>'}
            </div>
          </div>
        </div>` : ''}
      </div>`;
    }) : '<p class="empty">暂无待运行片段。</p>'}`;
}

function moduleLabel(mod) {
  if (mod.type === 'digestion' && mod.config?.purpose === 'diagnostic') return '诊断酶切';
  if (mod.type === 'digestion') return '载体酶切';
  if (mod.type === 'gel_extraction' && mod.config?.purpose === 'diagnostic') return '鉴定电泳';
  if (mod.type === 'gel_extraction') return '回收电泳';
  return (MODULE_META[mod.type] || { label: mod.type }).label;
}

function hasMiniprepBefore(plan, afterId) {
  const mods = plan.modules;
  if (!mods.length) return false;
  const endIdx = afterId === '__TOP__' ? -1 : (afterId ? mods.findIndex(m => m.id === afterId) : mods.length - 1);
  for (let i = 0; i <= endIdx; i++) {
    if (mods[i]?.type === 'miniprep') return true;
  }
  return false;
}

function renderWorkflowRail(plan, mode, day, insertAfterId) {
  const ro = mode === 'original';
  const isDraft = mode === 'draft';
  const isExec = mode === 'execute';
  const mods = plan.modules;
  const effectiveAfter = insertAfterId ?? (mods.length ? mods[mods.length - 1].id : '__TOP__');
  const afterMini = hasMiniprepBefore(plan, effectiveAfter);
  const anchorMod = mods.find(m => m.id === effectiveAfter);
  const anchorLabel = effectiveAfter === '__TOP__'
    ? '最前面'
    : anchorMod
      ? `${ordinal(mods.indexOf(anchorMod))} · ${anchorMod.title} 之后`
      : '列表末尾';

  const gapSlot = (afterKey, label) => ro ? '' : `
    <div class="rail-gap${effectiveAfter === afterKey ? ' active' : ''}" data-rail-gap="${h(afterKey)}">
      <button type="button" class="rail-gap-btn" data-act="wb-set-anchor" data-anchor="${h(afterKey)}" title="设在此处插入新模块">
        <span>${effectiveAfter === afterKey ? '● 插入位置：' + h(label) : '＋ 在此处插入'}</span>
      </button>
    </div>`;

  return `<div class="panel wb-rail">
    <div class="line wb-rail-head">
      <h2>流程排期与模块</h2>
      <small>${mods.length} 步${ro ? '' : ' · 可拖拽排序'}</small>
    </div>

    ${!ro && mods.length > 1 ? `<div class="rail-batch">
      <input type="date" id="wb-batch-day" aria-label="批量排期日期" value="${day}">
      ${button('wb-batch-apply', '批量设日期', 'soft')}
    </div>` : ''}

    <div class="rail-list">
      ${gapSlot('__TOP__', '最前面')}
      ${join(mods, (m, i) => {
        const canDel = isDraft || (isExec && !m.originalDay && !Object.keys(m.exec?.done || {}).length);
        const doneCount = Object.values(m.exec?.done || {}).length;
        return `<div class="rail-row${effectiveAfter === m.id ? ' anchor-above' : ''}" data-rail-mod="${m.id}" ${ro ? '' : 'draggable="true"'}>
          ${ro ? '' : '<span class="rail-grip" title="拖动调整顺序" aria-hidden="true">⠿</span>'}
          ${!ro && mods.length > 1 ? `<input type="checkbox" data-wb-batch="${m.id}" aria-label="勾选排期 ${i + 1}">` : ''}
          <button type="button" class="rail-jump" data-wb-jump="mod-${m.id}" data-anchor-mod="${m.id}">
            <span class="rail-ord">${ordinal(i)}</span>
            <span class="rail-text"><b>${h(m.title)}</b><small>${h(moduleLabel(m))}${doneCount ? ' · ✓' + doneCount : ''}</small></span>
          </button>
          ${ro
            ? `<small class="rail-ro-day">${m.originalDay ? m.originalDay.slice(5) : '未定'}</small>`
            : `<input type="date" class="rail-day" data-wb-rail-day="${m.id}" value="${m.day || ''}" aria-label="步骤 ${i + 1} 日期">`}
          ${canDel ? `<button type="button" class="rail-del" data-act="wb-rail-del" data-mod="${m.id}" aria-label="移除 ${h(m.title)}" title="移除模块">×</button>` : ''}
        </div>${gapSlot(m.id, `${ordinal(i)} 之后`)}`;
      })}
    </div>

    ${!ro ? `<div class="rail-dock">
      <div class="line rail-dock-head">
        <b>添加通用模块</b>
        <small>点击连加 / 拖到上方缝隙</small>
      </div>
      <div class="rail-anchor-note">当前插入点：<b>${h(anchorLabel)}</b>${afterMini ? ' <span class="ctx-tag">自动按 Miniprep 后验证配置</span>' : ''}</div>
      ${afterMini ? `<div class="rail-combo">${button('wb-insert-diag-pair', '⚡ 一键插入：诊断酶切 + 鉴定电泳', 'primary')}</div>` : ''}
      <div class="rail-bricks">
        ${join(UNIVERSAL_BRICKS, b => `<button type="button" class="wb-brick" draggable="true" data-act="wb-brick-add" data-btype="${b.type}" title="点击插入，或拖到上方流程线任意位置">＋ ${h(b.label)}</button>`)}
      </div>
    </div>` : ''}

    ${isExec ? `<div class="tools lower-sm">${go('brief', '查看英文收工草稿 →', 'soft')}</div>` : ''}
  </div>`;
}

function renderDiagnosticDigestion(plan, mod, mode) {
  const cfg = mod.config;
  const ex = mod.exec || { overrides: {}, done: {} };
  const diag = computeDiagnosticDigest(plan, mod);
  const ro = mode === 'original';
  const isExec = mode === 'execute';

  return `
    <div class="wb-bar">
      <label>验证内切酶（逗号分隔）<input data-wb-mcfg="diagnosticEnzymes" value="${h((cfg.diagnosticEnzymes || []).join(', '))}" ${ro ? 'readonly' : ''} placeholder="EcoRI-HF, BamHI-HF"></label>
      <label>单管总体系 (µL)<input type="number" min="5" max="100" data-wb-mcfg="reactionVol" value="${cfg.reactionVol ?? 10}" ${ro ? 'readonly' : ''}></label>
      <label>目标投入量 (ng)<input type="number" min="10" max="5000" data-wb-mcfg="targetInputNg" value="${cfg.targetInputNg ?? 300}" ${ro ? 'readonly' : ''}></label>
      <label>单酶体积 (µL)<input type="number" min="0.1" max="5" step="0.1" data-wb-mcfg="enzymeVol" value="${cfg.enzymeVol ?? 0.3}" ${ro ? 'readonly' : ''}></label>
      <label>Mastermix 余量 (%)<input type="number" min="0" max="50" step="5" data-wb-mcfg="excessPct" value="${cfg.excessPct ?? 10}" ${ro ? 'readonly' : ''}></label>
      <label>温育条件<input data-wb-mcfg="incubateTime" value="${h(cfg.incubateTime || '30 min')}" ${ro ? 'readonly' : ''}></label>
    </div>
    ${join(diag.warnings, w => `<div class="wb-warn">⚠ ${h(w)}</div>`)}
    <div class="wb-subcard">
      <div class="line"><b>覆盖构建体与预期酶切条带（bp，自动对照设计全长防填错）</b><small>留空全选；多条带用逗号分隔，如 6200, 2800, 1400</small></div>
      <div class="tools lower-sm">${join(plan.objects.constructs, c => {
        const activeCts = cfg.constructIds?.length ? cfg.constructIds : plan.objects.constructs.map(x => x.id);
        return `<label class="chip-check"><input type="checkbox" data-wb-diag-ct="${c.id}" ${checked(activeCts.includes(c.id))} ${ro ? 'disabled' : ''}>${h(c.name)}</label>`;
      })}</div>
      <div class="wb-ov-list lower-sm">${join(plan.objects.constructs.filter(c => !cfg.constructIds?.length || cfg.constructIds.includes(c.id)), c => {
        const bands = cfg.expectedBands?.[c.id] || [];
        const sumBp = bands.reduce((s, x) => s + Number(x || 0), 0);
        const designBp = constructWholeLengthBp(plan, c);
        const diff = Math.abs(sumBp - designBp);
        const mismatch = bands.length > 0 && designBp > 0 && diff > Math.max(150, designBp * 0.05);
        return `<div class="wb-diag-exp-row">
          <span><b>${h(c.name)}</b> <small>设计全长 ${designBp} bp</small></span>
          <div>
            <input data-wb-exp-bands="${c.id}" value="${h(bands.join(', '))}" ${ro ? 'readonly' : ''} placeholder="输入预期条带大小 (bp)，如 6200, 2800, 1400">
            ${bands.length ? `<small class="${mismatch ? 'moved-tag' : ''}">${mismatch ? '⚠ ' : '✓ '}条带合计 ${sumBp} bp${mismatch ? `（与设计全长差 ${diff} bp，请核对）` : '（与设计全长吻合）'}</small>` : ''}
          </div>
        </div>`;
      })}</div>
    </div>
    ${diag.count ? `
      <div class="wb-subcard">
        <div class="line">
          <b>批量酶切 Mastermix（${diag.count} 个候选克隆 · 按 ${diag.multiplier}× 配制）</b>
          <small>每管先分装 ${diag.masterMixPerTube} µL 酶切混合液，再按下方表格加各自质粒与补水</small>
        </div>
        <div class="table-wrap"><table class="wb-table">
          <thead><tr><th>组分</th><th class="num-col">单管 (µL)</th><th class="num-col">Mastermix (${diag.multiplier}×, µL)</th></tr></thead>
          <tbody>
            ${join(diag.mastermix, m => `<tr><td>${h(m.name)}</td><td class="num-col">${m.perTube}</td><td class="num-col"><b>${m.mix}</b></td></tr>`)}
            <tr class="total-row"><td><b>Total Mastermix</b></td><td class="num-col"><b>${diag.masterMixPerTube}</b></td><td class="num-col"><b>${diag.masterMixTotal}</b></td></tr>
          </tbody>
        </table></div>
      </div>
      <div class="wb-subcard">
        <div class="line"><b>逐候选加样表（自动承接 Miniprep 浓度）</b><small>总体系 ${diag.reactionVol} µL · ${h(cfg.incubateTemp || '37°C')} ${h(cfg.incubateTime || '30 min')}</small></div>
        <div class="table-wrap"><table class="wb-table">
          <thead><tr>
            <th>构建体 / 候选</th><th class="num-col">Miniprep 浓度 (ng/µL)</th>
            <th class="num-col">质粒 DNA (µL)</th><th class="num-col">补水 ddH2O (µL)</th>
            <th class="num-col">Mastermix (µL)</th>
            ${isExec ? '<th class="num-col">实加 DNA (µL)</th><th>确认</th>' : ''}
          </tr></thead>
          <tbody>
            ${join(diag.rows, row => {
              const doneDay = ex.done?.[row.key];
              const ov = ex.overrides?.[row.key] || '';
              return `<tr class="${doneDay ? 'done-row' : ''}">
                <td><b>${h(row.construct.name)}</b> / ${h(row.candidate.label || row.candidate.id)}
                  ${row.warnings.length ? `<small class="moved-tag">${h(row.warnings.join('；'))}</small>` : ''}</td>
                <td class="num-col">${row.conc != null ? row.conc : '<span class="pending-tag">待填 Miniprep 浓度</span>'}</td>
                <td class="num-col${row.dnaUl != null && row.dnaUl < 0.2 ? ' warn-cell' : ''}">${row.dnaUl != null ? `<b>${row.dnaUl}</b>` : '—'}</td>
                <td class="num-col">${row.ddH2O != null ? row.ddH2O : '—'}</td>
                <td class="num-col">${diag.masterMixPerTube}</td>
                ${isExec ? `<td class="num-col"><input class="ov-input${ov ? ' overridden' : ''}" inputmode="decimal" data-wb-ov="${row.key}" value="${h(ov)}" placeholder="${row.dnaUl ?? ''}"></td>
                  <td><label class="check"><input type="checkbox" data-wb-done="${row.key}" ${checked(doneDay)}>${doneDay ? '已切' : '待切'}</label></td>` : ''}
              </tr>`;
            })}
          </tbody>
        </table></div>
      </div>` : '<p class="empty">尚未在 Miniprep 模块中登记候选克隆；添加候选并填入 Miniprep 浓度后，此处自动生成批量酶切配方。</p>'}`;
}

function renderDigestion(plan, mod, mode) {
  const ro = mode === 'original';
  const purpose = mod.config?.purpose === 'diagnostic' ? 'diagnostic' : 'backbone';
  const switcher = ro ? '' : `<div class="wb-mode-bar">
    <span>模块用途：</span>
    <div class="seg seg-sm">
      <button type="button" data-act="wb-switch-purpose" data-mod="${mod.id}" data-purpose="backbone" ${purpose === 'backbone' ? 'aria-current="page"' : ''}>载体酶切制备</button>
      <button type="button" data-act="wb-switch-purpose" data-mod="${mod.id}" data-purpose="diagnostic" ${purpose === 'diagnostic' ? 'aria-current="page"' : ''}>Miniprep 诊断酶切</button>
    </div>
  </div>`;
  if (purpose === 'diagnostic') return switcher + renderDiagnosticDigestion(plan, mod, mode);
  const digs = computeDigestions(plan);
  const ex = mod.exec || { overrides: {}, done: {} };
  const isExec = mode === 'execute';
  if (!digs.length) {
    return switcher + '<p class="empty">当前没有设为「酶切制备」的载体（现成预切库存载体已自动跳过本模块，直接向组装供液）。</p>';
  }
  return switcher + `
    ${mod.config.note ? `<p class="wb-tip">提示：${h(mod.config.note)}</p>` : ''}
    ${join(digs, d => {
      const b = d.backbone;
      const doneDay = ex.done?.[b.id];
      const rows = [
        { key: 'dna', name: `${b.name} (${b.stockConc} ng/µL · 目标 ${b.targetInputNg} ng)`, vol: d.dnaUl ?? '待填浓度' },
        ...(b.enzymes || []).map((ez, i) => ({ key: `enz_${i}`, name: ez, vol: d.enzymeUl })),
        { key: 'buffer', name: b.buffer, vol: d.bufferUl },
        { key: 'ddH2O', name: 'ddH2O', vol: d.ddH2O ?? '—' },
      ];
      return `<div class="wb-subcard${doneDay ? ' done-card' : ''}">
        <div class="line">
          <div><b>${h(b.name)}</b> <small>${h((b.enzymes || []).join(' + ') || '未填酶')} · 温育 ${h(b.incubateTemp)} ${h(b.incubateTime)}${d.constructs.length ? ' · 供构建体：' + h(d.constructs.join('、')) : ''}</small></div>
          ${isExec ? `<label class="check"><input type="checkbox" data-wb-done="${b.id}" ${checked(doneDay)}>${doneDay ? '已完成 · ' + doneDay : '确认酶切完成'}</label>` : ''}
        </div>
        ${join(d.warnings, w => `<div class="wb-warn">⚠ ${h(w)}</div>`)}
        <div class="table-wrap"><table class="wb-table">
          <thead><tr><th>组分</th><th class="num-col">计划体积 (µL)</th>${isExec ? '<th class="num-col">实加微调 (µL)</th>' : ''}</tr></thead>
          <tbody>
            ${join(rows, r => {
              const ovKey = `${b.id}:${r.key}`;
              const ov = ex.overrides?.[ovKey] || '';
              return `<tr><td>${h(r.name)}</td><td class="num-col"><b>${r.vol}</b></td>
                ${isExec ? `<td class="num-col"><input class="ov-input${ov ? ' overridden' : ''}" inputmode="decimal" data-wb-ov="${ovKey}" value="${h(ov)}" placeholder="${r.vol}"></td>` : ''}</tr>`;
            })}
            <tr class="total-row"><td><b>Total</b></td><td class="num-col"><b>${d.totalVol}</b></td>${isExec ? '<td></td>' : ''}</tr>
          </tbody>
        </table></div>
      </div>`;
    })}`;
}

function renderDiagnosticGel(plan, mod, mode) {
  const cfg = mod.config;
  const ex = mod.exec || { observations: {}, done: {} };
  const {lanes, entries} = computeDiagnosticGelLanes(plan, mod);
  const isOriginal = mode === 'original';
  const isExec = mode === 'execute';
  const miniMod = plan.modules.find(m => m.type === 'miniprep');

  return `
    <div class="wb-bar">
      <label>DNA Ladder<select data-wb-mcfg="ladder" ${isOriginal ? 'disabled' : ''}>
        <option value="1kb_plus" ${cfg.ladder === '1kb_plus' ? 'selected' : ''}>NEB 1 kb Plus</option>
        <option value="100bp" ${cfg.ladder === '100bp' ? 'selected' : ''}>NEB 100 bp</option>
      </select></label>
      <label>胶浓度 (%)<select data-wb-mcfg="gelPct" ${isOriginal ? 'disabled' : ''}>
        <option value="1" ${Number(cfg.gelPct) === 1 ? 'selected' : ''}>1.0%</option>
        <option value="1.5" ${Number(cfg.gelPct) === 1.5 ? 'selected' : ''}>1.5%</option>
        <option value="2" ${Number(cfg.gelPct) === 2 ? 'selected' : ''}>2.0%</option>
      </select></label>
    </div>
    ${entries.length ? `
      ${renderGelStudioShell(plan, mod, mode, lanes)}
      <div class="wb-subcard">
        <div class="line">
          <b>候选图谱初筛与送测选择</b>
          <small>绿标 = 实拍条带符合预期（初筛依据，不替代测序）；圈标 = 选定送测序，自动同步到测序模块。</small>
        </div>
        <div class="table-wrap"><table class="wb-table">
          <thead><tr><th>泳道</th><th>构建体 / 候选</th><th>预期图谱 (bp)</th><th>实拍观察（英文，选填）</th><th>初筛符合</th><th>选定送测</th></tr></thead>
          <tbody>
            ${join(entries, e => {
              const obs = ex.observations?.[e.key] || '';
              const cand = e.candidate;
              return `<tr>
                <td><b>L${e.laneNum}</b></td>
                <td><b>${h(e.construct.name)}</b> / ${h(cand.label || cand.id)}</td>
                <td>${e.expectedBands.length ? e.expectedBands.join(' + ') + ' bp' : '<span class="pending-tag">请在诊断酶切中填预期 bp</span>'}</td>
                <td><input data-wb-gel-obs="${e.key}" value="${h(obs)}" ${isOriginal ? 'disabled' : ''} placeholder="e.g., Expected pattern"></td>
                <td><label class="check"><input type="checkbox" data-wb-diag-cand="${miniMod?.id || ''}:${e.construct.id}:${cand.id}:screenOk" ${checked(cand.screenOk)} ${isOriginal || !miniMod ? 'disabled' : ''}><span class="screen-tag">✓ 符合</span></label></td>
                <td><label class="check"><input type="checkbox" data-wb-diag-cand="${miniMod?.id || ''}:${e.construct.id}:${cand.id}:sentSeq" ${checked(cand.sentSeq)} ${isOriginal || !miniMod ? 'disabled' : ''}><span class="sent-tag">○ 送测</span></label></td>
              </tr>`;
            })}
          </tbody>
        </table></div>
        ${isExec ? `<div class="tools lower-sm">${join(plan.objects.constructs, c => {
          const doneDay = ex.done?.[c.id];
          return `<label class="chip-check"><input type="checkbox" data-wb-done="${c.id}" ${checked(doneDay)}>${h(c.name)} ${doneDay ? '已初筛 · ' + doneDay : '确认初筛完成'}</label>`;
        })}</div>` : ''}
      </div>` : '<p class="empty">暂无候选泳道。请先在 Miniprep 模块中添加候选克隆，并在「诊断酶切验证」中填写预期条带大小（bp）。</p>'}`;
}

function renderGelExtraction(plan, mod, mode) {
  const ro = mode === 'original';
  const purpose = mod.config?.purpose === 'diagnostic' ? 'diagnostic' : 'extraction';
  const switcher = ro ? '' : `<div class="wb-mode-bar">
    <span>模块用途：</span>
    <div class="seg seg-sm">
      <button type="button" data-act="wb-switch-purpose" data-mod="${mod.id}" data-purpose="extraction" ${purpose === 'extraction' ? 'aria-current="page"' : ''}>切胶回收与测浓度</button>
      <button type="button" data-act="wb-switch-purpose" data-mod="${mod.id}" data-purpose="diagnostic" ${purpose === 'diagnostic' ? 'aria-current="page"' : ''}>Miniprep 鉴定电泳</button>
    </div>
  </div>`;
  if (purpose === 'diagnostic') return switcher + renderDiagnosticGel(plan, mod, mode);
  const cfg = mod.config;
  const ex = mod.exec || { concentrations: {}, done: {} };
  const lanes = computeGelLanes(plan, mod);
  const isOriginal = mode === 'original';
  const readyBbs = activeReadyBackbones(plan);
  const items = [
    ...activeDigestBackbones(plan).map(b => ({ id: b.id, name: b.name, bp: b.lengthBp, role: '酶切载体', temps: [], hint: (b.enzymes || []).join('+') })),
    ...activePcrTargets(plan).map(f => ({ id: f.id, name: f.name, bp: f.lengthBp, role: f.role === 'backbone_pcr' ? '载体 PCR' : 'PCR 片段', temps: f.annealingTemps || [], hint: (f.annealingTemps || []).map(t => t + '°C').join(' / ') })),
  ];

  return switcher + `
    <div class="wb-bar">
      <label>DNA Ladder<select data-wb-mcfg="ladder" ${isOriginal ? 'disabled' : ''}>
        <option value="1kb_plus" ${cfg.ladder === '1kb_plus' ? 'selected' : ''}>NEB 1 kb Plus</option>
        <option value="100bp" ${cfg.ladder === '100bp' ? 'selected' : ''}>NEB 100 bp</option>
      </select></label>
      <label>胶浓度 (%)<select data-wb-mcfg="gelPct" ${isOriginal ? 'disabled' : ''}>
        <option value="1" ${Number(cfg.gelPct) === 1 ? 'selected' : ''}>1.0%</option>
        <option value="1.5" ${Number(cfg.gelPct) === 1.5 ? 'selected' : ''}>1.5%</option>
        <option value="2" ${Number(cfg.gelPct) === 2 ? 'selected' : ''}>2.0%</option>
      </select></label>
      <label class="check"><input type="checkbox" data-wb-mcfg="showRatios" ${checked(cfg.showRatios)} ${isOriginal ? 'disabled' : ''}>显示 A260/280、A260/230</label>
    </div>
    ${readyBbs.length ? `<p class="wb-tip">现成预切库存载体（${h(readyBbs.map(b => b.name).join('、'))}）已跳过跑胶回收，直接按库存浓度流向组装。</p>` : ''}
    ${renderGelStudioShell(plan, mod, mode, lanes)}
    <div class="wb-subcard">
      <div class="line"><b>切胶回收与 NanoDrop 实测浓度</b><small>点选实际切取的温度泳道（上方胶图同步绿框高亮），填入浓度后下方组装体积即时刷新。</small></div>
      <div class="table-wrap"><table class="wb-table">
        <thead><tr>
          <th>回收对象</th><th>预期长度</th><th>切胶泳道</th>
          <th>浓度 (ng/µL)</th>
          ${cfg.showRatios ? '<th>A260/280</th><th>A260/230</th>' : ''}
          ${mode === 'execute' ? '<th>回收确认</th>' : ''}
        </tr></thead>
        <tbody>
          ${join(items, it => {
            const rec = isOriginal ? {} : (ex.concentrations?.[it.id] || {});
            const doneDay = isOriginal ? null : ex.done?.[it.id];
            const pickedTokens = String(rec.cutFrom || '').split(/[,+/;\s]+/).map(s => s.replace('°C', '').trim()).filter(Boolean);
            const cutCell = it.temps.length
              ? `<div class="tools cut-chips">${join(it.temps, t => {
                  const on = pickedTokens.includes(String(t));
                  return `<button type="button" class="cut-chip${on ? ' on' : ''}" data-act="wb-toggle-cut" data-mod="${mod.id}" data-item="${it.id}" data-temp="${t}" ${isOriginal ? 'disabled' : ''}>${t}°C</button>`;
                })}</div>`
              : `<input data-wb-conc="${it.id}:cutFrom" value="${h(rec.cutFrom || '')}" placeholder="${h(it.hint)}" ${isOriginal ? 'disabled' : ''}>`;
            return `<tr>
              <td><b>${h(it.name)}</b> <small>${it.role}</small></td>
              <td>${it.bp} bp</td>
              <td>${cutCell}</td>
              <td><input inputmode="decimal" data-wb-conc="${it.id}:conc" value="${h(rec.conc || '')}" placeholder="现场填写" ${isOriginal ? 'disabled' : ''}></td>
              ${cfg.showRatios ? `
                <td><input inputmode="decimal" data-wb-conc="${it.id}:a260_280" value="${h(rec.a260_280 || '')}" placeholder="选填" ${isOriginal ? 'disabled' : ''}></td>
                <td><input inputmode="decimal" data-wb-conc="${it.id}:a260_230" value="${h(rec.a260_230 || '')}" placeholder="选填" ${isOriginal ? 'disabled' : ''}></td>` : ''}
              ${mode === 'execute' ? `<td><label class="check"><input type="checkbox" data-wb-done="${it.id}" ${checked(doneDay)}>${doneDay ? '已回收' : '待确认'}</label></td>` : ''}
            </tr>`;
          })}
        </tbody>
      </table></div>
    </div>`;
}

function renderAssembly(plan, mod, mode) {
  const cfg = mod.config;
  const ex = mod.exec || { overrides: {}, done: {} };
  const asms = computeAssemblies(plan, mod);
  const isOriginal = mode === 'original';
  const isExec = mode === 'execute';
  return `
    <div class="wb-bar">
      <label>Gibson 总体系 (µL)<input type="number" min="2" step="any" data-wb-asm-def="gibson:totalVol" value="${cfg.gibson.totalVol}" ${isOriginal ? 'readonly' : ''}></label>
      <label>Gibson Master Mix (µL)<input type="number" min="0.5" step="any" data-wb-asm-def="gibson:masterMixVol" value="${cfg.gibson.masterMixVol}" ${isOriginal ? 'readonly' : ''}></label>
      <label>默认载体量 (ng)<input type="number" min="1" step="any" data-wb-asm-def="gibson:vectorNg" value="${cfg.gibson.vectorNg}" ${isOriginal ? 'readonly' : ''}></label>
      <label>载体:片段 摩尔比 (1:X)<input type="number" min="0.5" step="0.5" data-wb-asm-def="gibson:molarRatio" value="${cfg.gibson.molarRatio}" ${isOriginal ? 'readonly' : ''}></label>
    </div>
    ${asms.length ? join(asms, a => {
      const ct = a.construct;
      const doneDay = ex.done?.[ct.id];
      const mixRows = a.method === 'gibson'
        ? [{ name: 'Gibson Master Mix', vol: a.fixedVol }]
        : [{ name: '10X T4 DNA Ligase Buffer', vol: a.bufferVol }, { name: 'T4 DNA Ligase', vol: a.ligaseVol }];
      return `<div class="wb-subcard${doneDay ? ' done-card' : ''}">
        <div class="line">
          <div>
            <b>${h(ct.name)}</b> ${pill(a.method === 'gibson' ? 'Gibson' : 'T4 Ligation')}
            <small>全长 ${a.wholePlasmidBp} bp（Insert 合计 ${a.totalInsertBp} bp，所需 Insert ${a.totalInsertNg} ng）· 载体 ${a.vectorNg} ng (${a.vectorPmol} pmol) · 1:${a.molarRatio}</small>
          </div>
          <div class="tools">
            ${!isOriginal ? `<span class="asm-inline-ctl">
              <select data-wb-asm-ct-method="${ct.id}" aria-label="${h(ct.name)} 组装方式">
                <option value="gibson" ${a.method === 'gibson' ? 'selected' : ''}>Gibson</option>
                <option value="ligation" ${a.method === 'ligation' ? 'selected' : ''}>Ligation</option>
              </select>
              <input type="number" min="1" step="5" data-wb-asm-ct="${ct.id}:vectorNg" value="${a.vectorNg}" title="本构建体载体投入量 (ng)" aria-label="${h(ct.name)} 载体 ng">
              <small>ng</small>
              <input type="number" min="0.5" step="0.5" data-wb-asm-ct="${ct.id}:molarRatio" value="${a.molarRatio}" title="本构建体摩尔比 1:X" aria-label="${h(ct.name)} 摩尔比">
              <small>×比</small>
            </span>` : ''}
            ${isExec ? `<label class="check"><input type="checkbox" data-wb-done="${ct.id}" ${checked(doneDay)}>${doneDay ? '已组装 · ' + doneDay : '确认组装完成'}</label>` : ''}
          </div>
        </div>
        ${join(a.warnings, w => `<div class="wb-warn">⚠ ${h(w)}</div>`)}
        ${a.overflow && !isOriginal ? `<div class="tools lower-sm">${button('wb-scale-vector', `按比例下调载体至 ${a.scaledVectorNg} ng（严格保持 ${a.totalVol} µL）`, 'soft', `data-mod="${mod.id}" data-ct="${ct.id}" data-ng="${a.scaledVectorNg}"`)}</div>` : ''}
        <div class="table-wrap"><table class="wb-table">
          <thead><tr>
            <th>组分</th><th class="num-col">长度 (bp)</th><th class="num-col">实测浓度 (ng/µL)</th>
            <th class="num-col">理论质量 (ng)</th><th class="num-col">计算体积 (µL)</th>
            ${isExec ? '<th class="num-col">实加微调 (µL)</th>' : ''}
          </tr></thead>
          <tbody>
            ${join(mixRows, mr => `<tr><td>${h(mr.name)}</td><td class="num-col">—</td><td class="num-col">—</td><td class="num-col">—</td><td class="num-col"><b>${mr.vol}</b></td>${isExec ? '<td></td>' : ''}</tr>`)}
            ${join(a.parts, p => {
              const ovKey = `${ct.id}:${p.id}`;
              const ov = ex.overrides?.[ovKey] || '';
              const lowVol = p.volUl != null && p.volUl < (cfg.gibson.pipetteMin || 0.2);
              return `<tr>
                <td><b>${h(p.name)}</b> <small>${p.role === 'backbone' ? '载体' : '片段'}</small></td>
                <td class="num-col">${p.lengthBp}</td>
                <td class="num-col">${p.conc != null ? `${p.conc} <small>${h(p.concSource)}</small>` : `<span class="pending-tag">${h(p.concSource)}</span>`}</td>
                <td class="num-col">${p.reqMassNg}</td>
                <td class="num-col${lowVol ? ' warn-cell' : ''}">${p.volUl != null ? `<b>${p.volUl}</b>` : '<span class="pending-tag">待测浓度</span>'}</td>
                ${isExec ? `<td class="num-col"><input class="ov-input${ov ? ' overridden' : ''}" inputmode="decimal" data-wb-ov="${ovKey}" value="${h(ov)}" placeholder="${p.volUl ?? ''}"></td>` : ''}
              </tr>`;
            })}
            <tr><td>ddH2O</td><td class="num-col">—</td><td class="num-col">—</td><td class="num-col">—</td>
              <td class="num-col"><b>${a.ddH2O != null ? a.ddH2O : '待计算'}</b></td>
              ${isExec ? `<td class="num-col">${a.hasOverrides && a.actualH2O != null ? `<small class="ov-diff">实补 <b>${a.actualH2O}</b></small>` : ''}</td>` : ''}</tr>
            <tr class="total-row"><td><b>Total</b></td><td colspan="3"><small>${h(a.incubation)}</small></td>
              <td class="num-col"><b>${a.actualTotalVol != null ? a.actualTotalVol : a.totalVol} µL</b></td>
              ${isExec ? `<td class="num-col">${a.hasOverrides && a.actualTotalWithOverrides != null ? `<small class="ov-diff">实加 <b>${a.actualTotalWithOverrides} µL</b></small>` : ''}</td>` : ''}</tr>
          </tbody>
        </table></div>
      </div>`;
    }) : '<p class="empty">请先在顶部添加构建体。</p>'}`;
}

function renderTransformation(plan, mod, mode) {
  const cfg = mod.config;
  const ex = mod.exec || { done: {} };
  const isOriginal = mode === 'original';
  return `
    <div class="wb-bar">
      <label>感受态细胞<input data-wb-mcfg="competentCells" value="${h(cfg.competentCells)}" ${isOriginal ? 'readonly' : ''}></label>
      <label>加样量 (µL)<input type="number" min="0.2" step="any" data-wb-mcfg="dnaVolUl" value="${cfg.dnaVolUl}" ${isOriginal ? 'readonly' : ''}></label>
      <label>复苏条件<input data-wb-mcfg="recoveryTime" value="${h(cfg.recoveryTime)}" ${isOriginal ? 'readonly' : ''}></label>
    </div>
    <div class="wb-simple-list">${join(plan.objects.constructs, c => {
      const doneDay = ex.done?.[c.id];
      return `<div class="line wb-simple-row">
        <div><b>${h(c.name)}</b> <small>抗性板：${h(c.antibiotic)} · 取 ${cfg.dnaVolUl} µL 组装液转化 ${h(cfg.competentCells)}</small></div>
        ${mode === 'execute' ? `<label class="check"><input type="checkbox" data-wb-done="${c.id}" ${checked(doneDay)}>${doneDay ? '已铺板 · ' + doneDay : '确认转化完成'}</label>` : ''}
      </div>`;
    })}</div>`;
}

function renderMiniprep(plan, mod, mode) {
  const ex = mod.exec || { candidates: {}, done: {} };
  const isOriginal = mode === 'original';
  const hasDiagGel = plan.modules.some(m => m.type === 'gel_extraction' && m.config?.purpose === 'diagnostic');
  return `<p class="wb-tip">商业试剂盒无需抄写步骤，本步只登记挑菌候选标签与 Miniprep 提取浓度（ng/µL）。初筛 pattern 判断与送测选择在后续「诊断酶切 + 鉴定电泳」完成后进行。</p>
    ${!hasDiagGel && !isOriginal ? `<div class="wb-flow-strip">尚未添加验证步骤：可在右侧流程栏点击本步，再用 <b>⚡ 一键插入：诊断酶切 + 鉴定电泳</b> 衔接初筛。</div>` : ''}
    ${join(plan.objects.constructs, c => {
      const rows = ex.candidates?.[c.id] || [];
      const doneDay = ex.done?.[c.id];
      return `<div class="wb-subcard${doneDay ? ' done-card' : ''}">
        <div class="line">
          <b>${h(c.name)}</b>
          <div class="tools">
            ${isOriginal ? '' : button('wb-add-cand', '＋ 添加候选', 'quiet', `data-mod="${mod.id}" data-ct="${c.id}"`)}
            ${mode === 'execute' ? `<label class="check"><input type="checkbox" data-wb-done="${c.id}" ${checked(doneDay)}>${doneDay ? '已完成 · ' + doneDay : '确认完成'}</label>` : ''}
          </div>
        </div>
        ${rows.length ? `<div class="table-wrap"><table class="wb-table">
          <thead><tr><th>候选标签</th><th>Miniprep 浓度 (ng/µL)</th><th>下游初筛状态（只读回查）</th>${isOriginal ? '' : '<th></th>'}</tr></thead>
          <tbody>${join(rows, r => `<tr>
            <td><input data-wb-cand="${c.id}:${r.id}:label" value="${h(r.label)}" ${isOriginal ? 'disabled' : ''}></td>
            <td><input inputmode="decimal" data-wb-cand="${c.id}:${r.id}:conc" value="${h(r.conc)}" placeholder="ng/µL" ${isOriginal ? 'disabled' : ''}></td>
            <td>${r.screenOk || r.sentSeq
              ? `${r.screenOk ? '<span class="screen-tag">✓ 电泳初筛符合</span> ' : ''}${r.sentSeq ? '<span class="sent-tag">○ 已选定送测</span>' : ''}`
              : '<small>待诊断酶切与电泳鉴定</small>'}</td>
            ${isOriginal ? '' : `<td><button type="button" class="rail-del" data-act="wb-del-cand" data-mod="${mod.id}" data-ct="${c.id}" data-cid="${r.id}" aria-label="移除候选 ${h(r.label || r.id)}" title="移除候选">×</button></td>`}
          </tr>`)}</tbody>
        </table></div>` : '<small>尚无候选记录，挑菌后点「添加候选」。</small>'}
      </div>`;
    })}`;
}

function renderSequencing(plan, mod, mode) {
  const ex = mod.exec || { done: {} };
  const isOriginal = mode === 'original';
  const miniMod = plan.modules.find(m => m.type === 'miniprep');
  return `<p class="wb-tip">各构建体按各自报告返回进度独立更新，不互相阻塞。确认序列后再手填 Benchling 编号。</p>
    ${join(plan.objects.constructs, c => {
      const doneDay = ex.done?.[c.id];
      const cands = miniMod?.exec?.candidates?.[c.id] || [];
      const sent = cands.filter(x => x.sentSeq);
      const ok = cands.filter(x => x.screenOk);
      return `<div class="wb-subcard${c.seqStatus === 'confirmed' ? ' done-card' : ''}" data-wb-construct="${c.id}">
        <div class="line">
          <div>
            <b>${h(c.name)}</b>
            ${sent.length ? `<small class="sent-tag">　已标记送测：${h(sent.map(x => x.label || x.id).join('、'))}</small>`
              : ok.length ? `<small class="screen-tag">　初筛符合：${h(ok.map(x => x.label || x.id).join('、'))}</small>` : ''}
          </div>
          ${mode === 'execute' ? `<label class="check"><input type="checkbox" data-wb-done="${c.id}" ${checked(doneDay)}>${doneDay ? '已核对 · ' + doneDay : '标记核对完成'}</label>` : ''}
        </div>
        <div class="wb-grid-4 lower-sm">
          <label>测序状态<select data-wb-c="seqStatus" ${isOriginal ? 'disabled' : ''}>
            <option value="not_sent" ${c.seqStatus === 'not_sent' ? 'selected' : ''}>尚未送测</option>
            <option value="awaiting" ${c.seqStatus === 'awaiting' ? 'selected' : ''}>等待测序报告 (Hold off)</option>
            <option value="received_pending" ${c.seqStatus === 'received_pending' ? 'selected' : ''}>报告已收，待核对</option>
            <option value="confirmed" ${c.seqStatus === 'confirmed' ? 'selected' : ''}>序列已确认正确</option>
          </select></label>
          <label>最终确认 Candidate<input data-wb-c="confirmedCandidate" value="${h(c.confirmedCandidate)}" placeholder="点下方候选或手填" ${isOriginal ? 'disabled' : ''}></label>
          <label>Benchling 编号（取得后手填）<input data-wb-c="benchlingId" value="${h(c.benchlingId)}" placeholder="如 P1299" ${isOriginal ? 'disabled' : ''}></label>
          <label class="check end-check"><input type="checkbox" data-wb-c="sufficientForUse" ${checked(c.sufficientForUse)} ${isOriginal ? 'disabled' : ''}>现有质粒量已够用</label>
        </div>
        ${cands.length && !isOriginal ? `<div class="tools lower-sm"><small>快速选定确认候选：</small>${join(cands, x => {
          const lbl = x.label || x.id;
          const activeCand = c.confirmedCandidate === lbl;
          return `<button type="button" class="cut-chip${activeCand ? ' on' : ''}" data-act="wb-pick-seq-cand" data-ct="${c.id}" data-label="${h(lbl)}">${h(lbl)}${x.sentSeq ? ' ○' : x.screenOk ? ' ✓' : ''}</button>`;
        })}</div>` : ''}
        ${c.seqStatus === 'confirmed' && c.confirmedCandidate ? `<div class="seq-en-preview" lang="en"><b>英文结论预览：</b>Sequencing confirmed that ${h(c.confirmedCandidate)} matched the intended ${h(c.name)} sequence.${c.benchlingId ? ` The plasmid was registered in Benchling as ${h(c.benchlingId)}.` : ''}</div>` : ''}
      </div>`;
    })}`;
}

function renderMidiprep(plan, mod, mode) {
  const ex = mod.exec || { concentrations: {}, done: {} };
  const isOriginal = mode === 'original';
  const needed = plan.objects.constructs.filter(c => c.needsMidiprep);
  if (!needed.length) {
    return '<p class="empty">当前没有勾选「需 Midiprep」的构建体（可在顶部构建体设置中随时勾选）。</p>';
  }
  return join(needed, c => {
    const rec = ex.concentrations?.[c.id] || {};
    const doneDay = ex.done?.[c.id];
    return `<div class="wb-subcard${doneDay ? ' done-card' : ''}" data-wb-construct="${c.id}">
      <div class="line">
        <b>${h(c.name)}</b>
        ${mode === 'execute' ? `<label class="check"><input type="checkbox" data-wb-done="${c.id}" ${checked(doneDay)}>${doneDay ? '已完成 · ' + doneDay : '确认 Midiprep 完成'}</label>` : ''}
      </div>
      <div class="wb-grid-3 lower-sm">
        <label>Midiprep 终浓度 (ng/µL)<input inputmode="decimal" data-wb-midi="${c.id}" value="${h(rec.conc || '')}" placeholder="现场填写" ${isOriginal ? 'disabled' : ''}></label>
        <label class="check end-check"><input type="checkbox" data-wb-c="sufficientForUse" ${checked(c.sufficientForUse)} ${isOriginal ? 'disabled' : ''}>确认用量已够用（可收尾）</label>
      </div>
    </div>`;
  });
}

function renderModuleBody(plan, mod, mode, ui = {}) {
  switch (mod.type) {
    case 'pcr_setup': return renderPcrSetup(plan, mod, mode);
    case 'thermocycler': return renderThermocycler(plan, mod, mode, ui);
    case 'digestion': return renderDigestion(plan, mod, mode);
    case 'gel_extraction': return renderGelExtraction(plan, mod, mode);
    case 'assembly': return renderAssembly(plan, mod, mode);
    case 'transformation': return renderTransformation(plan, mod, mode);
    case 'miniprep': return renderMiniprep(plan, mod, mode);
    case 'sequencing': return renderSequencing(plan, mod, mode);
    case 'midiprep': return renderMidiprep(plan, mod, mode);
    default: return '';
  }
}

function renderSidebar(plan, mode, day, insertAfterId) {
  const prog = constructProgress(plan);
  return renderWorkflowRail(plan, mode, day, insertAfterId) + `
    <div class="panel progress">
      <div class="line"><h2>构建体全程进度</h2>${pill(prog.length + ' 个目标')}</div>
      ${join(prog, p => `<div class="meter">
        <div class="line"><b>${h(p.construct.name)}</b><small>${p.done} / ${p.total}</small></div>
        <progress value="${p.done}" max="${Math.max(1, p.total)}"></progress>
        <small>${h(p.currentStage)}${p.construct.benchlingId ? ' · ' + h(p.construct.benchlingId) : ''}</small>
      </div>`)}
      <div class="hint">各目标独立推进：序列确认且用量够用后单独收尾，等待测序不阻塞其他构建体。</div>
    </div>`;
}

function renderFlowStrip(plan, mod) {
  const findMod = (type, purpose = null) => plan.modules.find(m => m.type === type && (!purpose || (m.config?.purpose || (type === 'digestion' ? 'backbone' : 'extraction')) === purpose));
  const jumpLink = (m, label) => m ? `<a href="#mod-${m.id}" data-wb-jump="mod-${m.id}">${h(label)}</a>` : `<span>${h(label)}</span>`;
  const parts = [];
  if (mod.type === 'pcr_setup') {
    const targets = activePcrTargets(plan);
    const tc = findMod('thermocycler');
    parts.push(`← 承接顶部设计（${targets.length} 个待扩增目标，自动去重）`);
    if (tc) parts.push(`→ 流向 ${jumpLink(tc, tc.title)}`);
  } else if (mod.type === 'thermocycler') {
    const pcr = findMod('pcr_setup');
    const gel = findMod('gel_extraction', 'extraction');
    if (pcr) parts.push(`← 承接 ${jumpLink(pcr, pcr.title)}`);
    if (gel) parts.push(`→ 流向 ${jumpLink(gel, gel.title)}`);
  } else if (mod.type === 'digestion' && mod.config?.purpose === 'diagnostic') {
    const mini = findMod('miniprep');
    const dgel = findMod('gel_extraction', 'diagnostic');
    if (mini) parts.push(`← 承接 ${jumpLink(mini, mini.title)} 候选浓度`);
    if (dgel) parts.push(`→ 预期条带流向 ${jumpLink(dgel, dgel.title)}`);
  } else if (mod.type === 'gel_extraction' && mod.config?.purpose === 'diagnostic') {
    const diag = findMod('digestion', 'diagnostic');
    const seq = findMod('sequencing');
    if (diag) parts.push(`← 预期图谱来自 ${jumpLink(diag, diag.title)}`);
    if (seq) parts.push(`→ 送测标记流向 ${jumpLink(seq, seq.title)}`);
  } else if (mod.type === 'gel_extraction') {
    const pcr = findMod('pcr_setup');
    const asm = findMod('assembly');
    if (pcr) parts.push(`← 泳道来自 ${jumpLink(pcr, pcr.title)} 与载体酶切`);
    if (asm) parts.push(`→ 实测浓度流向 ${jumpLink(asm, asm.title)}`);
  } else if (mod.type === 'assembly') {
    const gel = findMod('gel_extraction', 'extraction');
    const concs = measuredConcentrations(plan);
    const needed = [...activeDigestBackbones(plan), ...activePcrTargets(plan)];
    const filled = needed.filter(x => concs[x.id]).length;
    parts.push(`← 长度来自顶部设计`);
    if (gel) parts.push(`← 浓度来自 ${jumpLink(gel, `${gel.title}（已填 ${filled}/${needed.length}）`)}`);
  } else if (mod.type === 'sequencing') {
    const mini = findMod('miniprep');
    const dgel = findMod('gel_extraction', 'diagnostic');
    if (dgel) parts.push(`← 初筛与送测来自 ${jumpLink(dgel, dgel.title)}`);
    else if (mini) parts.push(`← 候选来自 ${jumpLink(mini, mini.title)}`);
  }
  return parts.length ? `<div class="wb-flow-strip">${parts.join('<span class="flow-sep">｜</span>')}</div>` : '';
}

export function workbenchView(plan, mode, day, focusModId = null, insertAfterId = null, ui = {}) {
  const isDraft = mode === 'draft';
  const isOriginal = mode === 'original';
  const isExec = mode === 'execute';
  const objTab = ui.objTab || 'constructs';
  const collapsed = ui.collapsed || new Set();
  const sourcePlan = isOriginal && plan.originalSnapshot
    ? { ...plan, ...plan.originalSnapshot, status: 'active' }
    : plan;
  const visibleModules = focusModId
    ? sourcePlan.modules.filter(m => m.id === focusModId)
    : sourcePlan.modules;

  const actions = isDraft
    ? button('wb-load-sample', '载入多构建体虚构示例', 'quiet')
      + button('wb-save', '保存草稿', '')
      + button('wb-publish', '定稿并开始执行 →', 'primary')
    : isExec
      ? button('wb-update', '保存现场记录', 'primary')
      : '';

  const segNav = !isDraft
    ? `<div class="line subhead">
        <div class="seg">
          <button data-go="original/${plan.id}" ${isOriginal ? 'aria-current="page"' : ''}>原计划快照</button>
          <button data-go="execute/${plan.id}" ${isExec ? 'aria-current="page"' : ''}>执行与当前计划</button>
        </div>
        <div class="tools">
          ${focusModId ? go('execute/' + plan.id, '展开全部模块', 'quiet') : ''}
          ${isExec ? `<small id="draft-status">台前填数与勾选后点保存</small>` : '<small>定稿时冻结的原计划</small>'}
        </div>
      </div>`
    : '';

  return `<div class="heading line">
      <div>
        <div class="kicker">Modular Experiment Workbench · ${isDraft ? '草稿规划' : isOriginal ? '原计划' : '台前执行 · ' + day}</div>
        <h1>${isDraft ? '模块化实验计划' : h(plan.title)}</h1>
      </div>
      <div class="tools">${go('plans', '所有计划', 'quiet')}${actions}</div>
    </div>
    <div class="layout wb-layout">
      <section>
        ${segNav}
        ${isDraft ? `<div class="panel">
          <div class="line"><h2>计划基本信息</h2><small id="draft-status">${plan.revision ? '已保存草稿 · #' + plan.revision : '尚未保存'}</small></div>
          <label class="plantitle">计划名称（英文标题，进入正式记录）<input data-wb-title value="${h(plan.title)}" maxlength="120" placeholder="e.g., CL-20 Chimera Panel"></label>
        </div>` : ''}
        ${renderObjectsEditor(sourcePlan, !isDraft, objTab)}
        <div class="line sectiontitle">
          <h2>实验执行模块</h2>
          <small>在右侧「流程排期与模块」栏可随时拖拽排序、排期或连续插入模块</small>
        </div>
        ${join(visibleModules, m => {
          const realIdx = sourcePlan.modules.indexOf(m);
          const moved = !isDraft && m.originalDay !== m.day;
          const isFolded = collapsed.has(m.id);
          return `<article class="panel wb-module${isFolded ? ' is-folded' : ''}" id="mod-${m.id}" data-wb-mod="${m.id}">
            <div class="line wb-mod-head">
              <div class="tools">
                <button type="button" class="fold-btn" data-act="wb-toggle-fold" data-mod="${m.id}" aria-expanded="${!isFolded}" title="${isFolded ? '展开模块' : '收起模块'}">${isFolded ? '▸' : '▾'}</button>
                <span class="num">${ordinal(realIdx)}</span>
                ${pill(moduleLabel(m))}
                ${isDraft
                  ? `<input class="wb-mod-title" data-wb-mtitle value="${h(m.title)}" maxlength="120">`
                  : `<h2>${h(m.title)}</h2>`}
              </div>
              <div class="tools">
                ${isOriginal
                  ? `<small>原定：${m.originalDay || '未定日'}</small>`
                  : `<label class="wb-day-inline"><span>日期</span><input type="date" data-wb-mday value="${m.day || ''}" aria-label="模块日期 ${realIdx + 1}"></label>`}
                ${moved ? `<small class="moved-tag">原定 ${m.originalDay || '未定日'}</small>` : ''}
              </div>
            </div>
            ${isFolded ? '' : renderFlowStrip(sourcePlan, m) + renderModuleBody(sourcePlan, m, mode, ui)}
          </article>`;
        })}
      </section>
      <aside class="wb-aside">${renderSidebar(sourcePlan, mode, day, insertAfterId)}</aside>
    </div>`;
}

export function modularTodayEntries(db, day) {
  const tasks = [];
  const past = [];
  const later = [];
  const included = [];
  for (const p of db.plans.filter(x => x.kind === 'modular' && x.status === 'active')) {
    for (const m of p.modules) {
      const doneCount = Object.values(m.exec?.done || {}).filter(d => d && d <= day).length;
      if (m.day === day) {
        if (!included.includes(p)) included.push(p);
        tasks.push(`<div class="line listrow">
          <div>
            <div class="tools">${pill(moduleLabel(m))}<small>${h(p.title)}</small>${doneCount ? pill('已确认 ' + doneCount + ' 项') : pill('待执行', 'neutral')}</div>
            <h3>${h(m.title)}</h3>
            <p class="muted">${join(p.objects.constructs, (c, i) => (i ? ' · ' : '') + h(c.name))}</p>
          </div>
          ${go('execute/' + p.id + '/' + m.id, '打开台前配方 →', 'primary')}
        </div>`);
      } else if (m.day && m.day < day && !doneCount) {
        past.push(`<div class="line reminder"><div>${h(m.title)}<small>${h(p.title)} · 原定 ${m.day}</small></div>${go('execute/' + p.id + '/' + m.id, '去核对', 'quiet')}</div>`);
      } else if (!m.day || m.day > day) {
        later.push(`<div class="line reminder"><div>${h(m.title)}<small>${h(p.title)} · ${m.day || '未定日'}</small></div>${go('execute/' + p.id + '/' + m.id, '查看模块', 'quiet')}</div>`);
      }
    }
  }
  return { tasks, past, later, included };
}
