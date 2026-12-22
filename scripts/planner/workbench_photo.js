// Interactive DNA Gel Photo Studio: stacked Expected-vs-Actual vertical alignment,
// non-destructive 90°/fine leveling, crop with live equal-width Lane Map header,
// 1-click Ladder ticks, on-gel local band markers (arrows & cut-boxes), and PNG/SVG export.
import {h} from './html.js';
import {LADDERS, fmtBpShort, renderSimulatedGel} from './workbench_gel.js';
import {computeGelLanes, computeDiagnosticGelLanes} from './workbench_engine.js';
import {decodeTiff} from './wb_tiff.js';

const LEFT_PAD = 52;
const RIGHT_PAD = 8;
const MARK_COLORS = [
  { hex: '#34d399', cls: 'c-emerald', name: '绿色' },
  { hex: '#38bdf8', cls: 'c-cyan', name: '蓝色' },
  { hex: '#fbbf24', cls: 'c-amber', name: '琥珀' },
  { hex: '#fb7185', cls: 'c-rose', name: '玫红' },
];

const GROUP_PALETTE = [
  { key: 'teal',    accent: '#0d9488', bg: '#effcf9', text: '#115e59' },
  { key: 'sky',     accent: '#0284c7', bg: '#eff8ff', text: '#075985' },
  { key: 'indigo',  accent: '#4f46e5', bg: '#f2f4ff', text: '#3730a3' },
  { key: 'amber',   accent: '#d97706', bg: '#fffbeb', text: '#92400e' },
  { key: 'rose',    accent: '#e11d48', bg: '#fff1f4', text: '#9f1239' },
];
const SLATE_THEME   = { key: 'slate',   accent: '#64748b', bg: '#f4f7f9', text: '#334155' };
const EMERALD_THEME = { key: 'emerald', accent: '#059669', bg: '#ecfdf5', text: '#065f46' };
const EMPTY_THEME   = { key: 'empty',   accent: '#cbd5e1', bg: '#f1f5f7', text: '#94a3b8' };

function computeTrackW(laneCount) {
  const n = Math.max(1, laneCount);
  if (n <= 10) return 500;
  return n * 52;
}

function laneBandsSummary(lane) {
  if (lane.kind === 'empty') return '';
  if (lane.kind === 'ladder') return 'Ladder';
  const bps = (lane.bands || []).filter(b => b.primary).map(b => fmtBpShort(b.bp));
  return bps.length ? bps.join('+') : '';
}

function buildLaneGroups(lanes, isDiagnostic) {
  const groups = [];
  let pcrIdx = 0;
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    let key, title, bp, theme;
    if (lane.kind === 'ladder') {
      key = '__ladder__';
      title = 'Marker';
      bp = '';
      theme = SLATE_THEME;
    } else if (lane.kind === 'empty') {
      key = `__empty__:${i}`;
      title = '空孔';
      bp = '';
      theme = EMPTY_THEME;
    } else if (isDiagnostic) {
      key = `ct:${lane.constructId || lane.sub || i}`;
      title = lane.constructName || lane.sub || lane.label;
      bp = laneBandsSummary(lane);
      theme = null;
    } else {
      key = `it:${lane.itemId || lane.label}`;
      title = lane.label;
      bp = laneBandsSummary(lane);
      theme = lane.kind === 'digest' ? EMERALD_THEME : null;
    }

    const prev = groups[groups.length - 1];
    if (prev && prev.key === key) {
      prev.end = i;
      prev.span += 1;
      prev.lanes.push({ lane, idx: i });
    } else {
      if (!theme) {
        theme = GROUP_PALETTE[pcrIdx % GROUP_PALETTE.length];
        pcrIdx += 1;
      }
      groups.push({
        key,
        title,
        bp,
        theme,
        start: i,
        end: i,
        span: 1,
        isEmpty: lane.kind === 'empty',
        isLadder: lane.kind === 'ladder',
        lanes: [{ lane, idx: i }],
      });
    }
  }
  // Attach theme accents onto cloned lane objects for synchronized SVG/Canvas rendering
  const decorated = lanes.map(l => ({ ...l }));
  for (const g of groups) {
    for (const item of g.lanes) {
      decorated[item.idx].groupAccent = g.isEmpty ? '' : g.theme.accent;
      decorated[item.idx].groupTheme = g.theme.key;
      decorated[item.idx].isGroupStart = item.idx === g.start && item.idx > 0;
    }
  }
  return { groups, decorated };
}

// In-memory cache of fetched attachment images & UI state across workbench redraws.
const imageCache = new Map(); // attachment -> { blob, img, width, height, mime }
const rotCache = new Map();   // key -> offscreen canvas
const uiStateByMod = new Map(); // modId -> { tool, showSim, showRaw, exportWithSim, activeTick, customTick, markKind, markColor, markLabel, selectedMarkId }

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function getUi(modId, photo, ladderKey) {
  let st = uiStateByMod.get(modId);
  const ladder = LADDERS[ladderKey] || LADDERS['1kb_plus'];
  if (!st) {
    st = {
      tool: photo && !photo.calibrated ? 'calibrate' : 'view',
      showSim: true,
      calShowSim: true,
      showRaw: false,
      exportWithSim: true,
      activeTick: ladder.quickTicks[0] || '10k',
      customTick: '',
      markKind: 'arrow',
      markColor: '#34d399',
      markLabel: '',
      selectedMarkId: null,
    };
    uiStateByMod.set(modId, st);
  }
  return st;
}

function defaultPhotoMeta(uploadMeta) {
  return {
    attachment: uploadMeta.attachment,
    originalName: uploadMeta.originalName,
    mime: uploadMeta.mime,
    bytes: uploadMeta.bytes,
    rotate90: 0,
    fineAngle: 0,
    invert: false,
    calibrated: false,
    crop: { left: 0.06, top: 0.12, right: 0.94, bottom: 0.88 },
    rulerTicks: [],
    marks: [],
  };
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码实拍胶图。'));
    img.src = src;
  });
}

async function fetchAttachmentImage(attachment, mime, authHeaders) {
  if (imageCache.has(attachment)) return imageCache.get(attachment);
  const resp = await fetch(`/api/attachment/${encodeURIComponent(attachment)}`, { headers: authHeaders() });
  if (!resp.ok) throw new Error('无法读取实拍胶图附件。');
  const blob = await resp.blob();
  const realMime = mime || blob.type || 'image/png';
  let img;
  if (realMime === 'image/tiff' || attachment.endsWith('.tif')) {
    const buf = await blob.arrayBuffer();
    const previewUrl = await decodeTiff(buf);
    img = await loadImageElement(previewUrl);
  } else {
    const url = URL.createObjectURL(blob);
    try {
      img = await loadImageElement(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const entry = { blob, img, width: img.naturalWidth, height: img.naturalHeight, mime: realMime };
  imageCache.set(attachment, entry);
  return entry;
}

function getRotatedCanvas(entry, attachment, rotate90, fineAngle, invert) {
  const r90 = ((Number(rotate90) || 0) % 360 + 360) % 360;
  const fine = Math.round((Number(fineAngle) || 0) * 10) / 10;
  const inv = !!invert;
  const key = `${attachment}|${r90}|${fine}|${inv ? 1 : 0}`;
  if (rotCache.has(key)) return rotCache.get(key);

  const src = entry.img;
  const sw = entry.width;
  const sh = entry.height;
  // Cap working preview resolution at 2400px on longest side for snappy 60fps interaction
  const down = Math.min(1, 2400 / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * down));
  const dh = Math.max(1, Math.round(sh * down));
  const swap = r90 === 90 || r90 === 270;
  const outW = swap ? dh : dw;
  const outH = swap ? dw : dh;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = inv ? '#f8fafc' : '#0b1014';
  ctx.fillRect(0, 0, outW, outH);
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(((r90 + fine) * Math.PI) / 180);
  if (inv) ctx.filter = 'invert(1)';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();

  if (rotCache.size > 16) {
    const first = rotCache.keys().next().value;
    rotCache.delete(first);
  }
  rotCache.set(key, canvas);
  return canvas;
}

function getHighResCroppedCanvas(entry, photo) {
  const r90 = ((Number(photo.rotate90) || 0) % 360 + 360) % 360;
  const fine = Number(photo.fineAngle) || 0;
  const inv = !!photo.invert;
  const sw = entry.width;
  const sh = entry.height;
  const swap = r90 === 90 || r90 === 270;
  const fullW = swap ? sh : sw;
  const fullH = swap ? sw : sh;

  const c = photo.crop || { left: 0, top: 0, right: 1, bottom: 1 };
  const cx = Math.round(c.left * fullW);
  const cy = Math.round(c.top * fullH);
  const cw = Math.max(16, Math.round((c.right - c.left) * fullW));
  const ch = Math.max(16, Math.round((c.bottom - c.top) * fullH));
  const scale = Math.min(1, 3200 / Math.max(cw, ch));

  const out = document.createElement('canvas');
  out.width = Math.round(cw * scale);
  out.height = Math.round(ch * scale);
  const ctx = out.getContext('2d');
  ctx.fillStyle = inv ? '#ffffff' : '#0b1014';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-cx + fullW / 2, -cy + fullH / 2);
  ctx.rotate(((r90 + fine) * Math.PI) / 180);
  if (inv) ctx.filter = 'invert(1)';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(entry.img, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
  return out;
}

function renderSharedHeaderHtml(lanes, groups, mod, isDiagnostic, ro) {
  return `<div class="gel-shared-head">
    <div class="gel-head-gutter"><span>样本</span><span>泳道</span></div>
    <div class="gel-head-stack">
      <div class="gel-group-row">
        ${groups.map(g => {
          const spanCls = g.span <= 12 ? `gspan-${g.span}` : 'gspan-1';
          if (g.isEmpty) {
            return `<div class="gel-group-cell ${spanCls} gt-empty" data-gspan="${g.span}"><span class="gel-gname">—</span></div>`;
          }
          return `<div class="gel-group-cell ${spanCls} gt-${g.theme.key}" data-gspan="${g.span}" title="${h(g.title)}${g.bp ? ' · ' + h(g.bp) : ''}">
            <b class="gel-gname">${h(g.title)}</b>
            ${g.bp ? `<small class="gel-gbp">${h(g.bp)}</small>` : ''}
          </div>`;
        }).join('')}
      </div>
      <div class="gel-head-track">
        ${lanes.map((lane, i) => {
          const gStart = lane.isGroupStart ? ' is-gstart' : '';
          if (lane.kind === 'empty') {
            return `<div class="gel-head-cell is-empty${gStart}">
              <span class="gel-hlnum">空孔</span>
              ${ro ? '' : `<button type="button" class="gel-empty-del" data-gs-del-empty="${h(lane.afterId)}:${lane.spacerIndex}" title="移除此空泳道">×</button>`}
            </div>`;
          }
          const subLabel = lane.kind === 'ladder'
            ? 'Ladder'
            : isDiagnostic
              ? (lane.label || `L${i + 1}`)
              : (lane.sub || '');
          let badges = '';
          if (!isDiagnostic && lane.kind !== 'ladder') {
            if (lane.temp != null) {
              badges = `<button type="button" class="gel-hbadge${lane.excised ? ' on-cut' : ''}" data-act="wb-toggle-cut" data-mod="${mod.id}" data-item="${h(lane.itemId)}" data-temp="${lane.temp}" ${ro ? 'disabled' : ''} title="点击标记/取消实际切胶泳道">${lane.excised ? '✂' : '切'}</button>`;
            } else if (lane.excised) {
              badges = `<span class="gel-hbadge on-cut" title="已记录回收">✂</span>`;
            }
          } else if (isDiagnostic && lane.kind !== 'ladder') {
            const base = `${lane.miniModId}:${lane.constructId}:${lane.candidateId}`;
            badges = `<span class="gel-hbadge-pair">
              <button type="button" class="gel-hbadge${lane.screenOk ? ' on-ok' : ''}" data-gs-cand="${h(base)}:screenOk" ${ro || !lane.miniModId ? 'disabled' : ''} title="初筛条带符合预期">✓</button>
              <button type="button" class="gel-hbadge${lane.sentSeq ? ' on-seq' : ''}" data-gs-cand="${h(base)}:sentSeq" ${ro || !lane.miniModId ? 'disabled' : ''} title="选定送测序">○</button>
            </span>`;
          }
          const bgCls = lane.groupTheme ? ` gt-bg-${lane.groupTheme}` : '';
          return `<div class="gel-head-cell${bgCls}${gStart}${lane.excised || lane.screenOk ? ' is-hi' : ''}${lane.sentSeq ? ' is-seq' : ''}">
            <span class="gel-hlnum">L${i + 1}</span>
            ${subLabel ? `<small class="gel-hsub" title="${h(subLabel)}">${h(subLabel)}</small>` : ''}
            ${badges}
          </div>`;
        }).join('')}
      </div>
    </div>
    <div></div>
  </div>`;
}

export function renderGelStudioShell(plan, mod, mode, rawLanes) {
  const cfg = mod.config || {};
  const isDiagnostic = cfg.purpose === 'diagnostic';
  const ro = mode === 'original';
  const photo = mod.exec?.gelPhoto || null;
  const ladderKey = cfg.ladder || '1kb_plus';
  const gelPct = Number(cfg.gelPct) || 1.0;
  const { groups, decorated: lanes } = buildLaneGroups(rawLanes, isDiagnostic);
  const trackW = computeTrackW(lanes.length);
  const totalW = LEFT_PAD + trackW + RIGHT_PAD;
  const ui = getUi(mod.id, photo, ladderKey);

  const nonEmptyLanes = lanes.filter(l => l.kind !== 'empty');
  const emptyControl = ro ? '' : `<div class="gel-spacer-bar">
    <span class="gel-spacer-label">泳道留空：</span>
    <select data-gs-empty-after aria-label="选择在哪个泳道后插入空孔">
      ${nonEmptyLanes.map((l, idx) => `<option value="${h(l.id)}">${idx === 0 ? 'Marker 后' : `${h(l.label)}${l.sub ? ' (' + h(l.sub) + ')' : ''} 后`}</option>`).join('')}
    </select>
    <button type="button" class="quiet" data-gs-add-empty>＋ 插入空泳道</button>
    ${(cfg.emptyAfter || []).length ? `<small>已插入 ${cfg.emptyAfter.length} 个空泳道（可在表头点 × 删除）</small>` : '<small>中间刻意留空时插入占位，表头与实拍自动对齐</small>'}
  </div>`;

  // Before a real photo is uploaded: show Expected Simulated Gel + Shared Grouped Header + Clean Upload Dropzone
  if (!photo) {
    return `<div class="gel-studio-host" data-gel-studio="${mod.id}">
      ${emptyControl}
      <div class="gel-stack-scroll">
        <div class="gel-stack-inner">
          <div class="gel-sim-wrap">
            ${renderSimulatedGel(lanes, ladderKey, gelPct, { hideHeader: true, compact: true, leftPad: LEFT_PAD, rightPad: RIGHT_PAD, trackW, gelH: 152 })}
          </div>
          ${renderSharedHeaderHtml(lanes, groups, mod, isDiagnostic, ro)}
        </div>
      </div>
      ${ro ? '<p class="gel-photo-empty-ro">原始计划版本不含现场实拍凝胶照片。</p>' : `
        <div class="gel-dropzone" data-gs-dropzone>
          <input type="file" hidden data-gs-file accept="image/png,image/jpeg,image/webp,image/tiff,.tif,.tiff">
          <div class="gel-dz-copy">
            <b>📷 上传实拍凝胶照片 · 上下同列对照</b>
            <small>支持 PNG / JPEG / WebP / 单页 TIFF（≤ 16 MiB）· 原图逐字节存入附件库，支持转正调平、预期模拟同步裁剪、快速点标刻度与就地条带标记</small>
          </div>
          <button type="button" class="soft" data-gs-pick>选择实拍照片</button>
        </div>`}
    </div>`;
  }

  const tool = ro ? 'view' : ui.tool;
  const ladder = LADDERS[ladderKey] || LADDERS['1kb_plus'];
  const ticks = photo.rulerTicks || [];
  const marks = photo.marks || [];
  const selectedMark = marks.find(m => m.id === ui.selectedMarkId) || null;

  let subBar = '';
  if (!ro && tool === 'calibrate') {
    subBar = `<div class="gel-subbar gel-cal-bar">
      <div class="tools">
        <button type="button" class="quiet" data-gs-rot="-90" title="逆时针旋转 90°">↺ 90°</button>
        <button type="button" class="quiet" data-gs-rot="90" title="顺时针旋转 90°">↻ 90°</button>
        <label class="gel-angle-ctl">调平 <input type="range" min="-15" max="15" step="0.2" value="${photo.fineAngle || 0}" data-gs-angle> <b data-gs-angle-val>${(photo.fineAngle || 0) >= 0 ? '+' : ''}${Number(photo.fineAngle || 0).toFixed(1)}°</b></label>
        <button type="button" class="quiet" data-gs-angle-zero>归零</button>
        <label class="check"><input type="checkbox" data-gs-cal-sim ${ui.calShowSim ? 'checked' : ''}>预期模拟参照</label>
      </div>
      <div class="tools">
        <button type="button" class="quiet" data-gs-reset-crop>重置裁剪</button>
        <button type="button" class="primary" data-gs-done-cal>✓ 完成校准</button>
      </div>
      <small class="gel-subhint">拖动裁剪框左右边线，让上方实时联动的「预期模拟条带 + 分组表头」与下方实拍条带逐列对齐；裁剪只影响展示，不改写原图。</small>
    </div>`;
  } else if (!ro && tool === 'ruler') {
    const placedLabels = new Set(ticks.map(t => t.label));
    subBar = `<div class="gel-subbar">
      <div class="tools">
        <span class="gel-sublabel">选择刻度后点击 Marker 对应条带：</span>
        ${ladder.quickTicks.map(lbl => `<button type="button" class="gel-tick-chip${ui.activeTick === lbl ? ' active' : ''}${placedLabels.has(lbl) ? ' placed' : ''}" data-gs-pick-tick="${h(lbl)}">${h(lbl)}</button>`).join('')}
        <input class="gel-tick-custom" data-gs-custom-tick value="${h(ui.customTick)}" placeholder="自定义如 4k" maxlength="14">
      </div>
      ${ticks.length ? `<div class="tools gel-placed-list">
        <small>已标刻度（图上可上下拖动）：</small>
        ${ticks.map(t => `<span class="gel-placed-pill">${h(t.label)} <button type="button" data-gs-del-tick="${h(t.id)}" aria-label="删除刻度 ${h(t.label)}">×</button></span>`).join('')}
      </div>` : '<small class="gel-subhint">只标离目标条带最近的 3–5 个关键刻度即可；点一下落点后会自动切换到下一个常用刻度。</small>'}
    </div>`;
  } else if (!ro && tool === 'mark') {
    subBar = `<div class="gel-subbar">
      <div class="tools">
        <div class="seg seg-sm">
          <button type="button" data-gs-mkind="arrow" ${ui.markKind === 'arrow' ? 'aria-current="page"' : ''}>◂ 条带箭头</button>
          <button type="button" data-gs-mkind="cutbox" ${ui.markKind === 'cutbox' ? 'aria-current="page"' : ''}>▭ 切胶虚线框</button>
        </div>
        <input class="gel-mark-input" data-gs-mlabel value="${h(selectedMark ? selectedMark.label : ui.markLabel)}" placeholder="选填英文短签，如 Target / Uncut" maxlength="32">
        <span class="gel-color-dots">${MARK_COLORS.map(c => `<button type="button" class="gel-cdot ${c.cls}${(selectedMark ? selectedMark.color : ui.markColor) === c.hex ? ' active' : ''}" data-gs-mcolor="${c.hex}" aria-label="${c.name}"></button>`).join('')}</span>
        ${selectedMark ? `<button type="button" class="quiet danger-txt" data-gs-del-mark="${h(selectedMark.id)}">删除选中</button>` : ''}
      </div>
      <small class="gel-subhint">直接在胶面目标条带旁点击落点，可拖拽调整位置（不再拉长线到胶图最右侧）。点击已有标记可改字或删除。</small>
    </div>`;
  }

  return `<div class="gel-studio-host" data-gel-studio="${mod.id}">
    ${emptyControl}
    <div class="gel-toolbar">
      <div class="tools">
        ${ro ? '' : `<div class="seg seg-sm">
          <button type="button" data-gs-tool="view" ${tool === 'view' ? 'aria-current="page"' : ''}>查看对照</button>
          <button type="button" data-gs-tool="calibrate" ${tool === 'calibrate' ? 'aria-current="page"' : ''}>校准裁剪</button>
          <button type="button" data-gs-tool="ruler" ${tool === 'ruler' ? 'aria-current="page"' : ''}>点标刻度${ticks.length ? ` (${ticks.length})` : ''}</button>
          <button type="button" data-gs-tool="mark" ${tool === 'mark' ? 'aria-current="page"' : ''}>就地标记${marks.length ? ` (${marks.length})` : ''}</button>
        </div>`}
        <button type="button" class="quiet${ui.showSim ? ' is-on' : ''}" data-gs-toggle-sim>${ui.showSim ? '▾ 预期模拟' : '▸ 预期模拟'}</button>
        <button type="button" class="quiet${photo.invert ? ' is-on' : ''}" data-gs-invert title="非破坏性反相显示（黑底亮带 ↔ 白底黑带）">◐ 反相</button>
        <button type="button" class="quiet${ui.showRaw ? ' is-on' : ''}" data-gs-raw title="查看未裁剪未标注的原始图像">只看原图</button>
      </div>
      <div class="tools">
        <button type="button" class="quiet" data-gs-download-raw>另存原图</button>
        <button type="button" class="quiet" data-gs-export="png">导出 PNG</button>
        <button type="button" class="quiet" data-gs-export="svg">导出 SVG</button>
        ${ro ? '' : `
          <input type="file" hidden data-gs-file accept="image/png,image/jpeg,image/webp,image/tiff,.tif,.tiff">
          <button type="button" class="quiet" data-gs-pick>更换照片</button>
          <button type="button" class="quiet danger-txt" data-gs-remove>移除</button>`}
      </div>
    </div>
    ${subBar}
    ${tool === 'calibrate' ? `
      <div class="gel-cal-stage-wrap">
        <canvas class="gel-cal-canvas" data-gs-cal-canvas></canvas>
      </div>
    ` : `
      <div class="gel-stack-scroll">
        <div class="gel-stack-inner">
          ${ui.showSim && !ui.showRaw ? `<div class="gel-sim-wrap">
            ${renderSimulatedGel(lanes, ladderKey, gelPct, { hideHeader: true, compact: true, leftPad: LEFT_PAD, rightPad: RIGHT_PAD, trackW, gelH: 148 })}
          </div>` : ''}
          ${ui.showRaw ? '' : renderSharedHeaderHtml(lanes, groups, mod, isDiagnostic, ro)}
          <div class="gel-real-wrap">
            <canvas class="gel-real-canvas" data-gs-real-canvas width="${totalW}" height="240"></canvas>
          </div>
        </div>
      </div>
    `}
    <div class="gel-foot-bar">
      <span class="gel-foot-meta">原图：<b>${h(photo.originalName)}</b> · 旋转 ${photo.rotate90 || 0}° / 调平 ${(photo.fineAngle || 0) >= 0 ? '+' : ''}${Number(photo.fineAngle || 0).toFixed(1)}°${photo.invert ? ' · 反相显示' : ''} · 原文件逐字节保存未改写</span>
      <label class="check gel-foot-opt"><input type="checkbox" data-gs-exp-sim ${ui.exportWithSim ? 'checked' : ''}>导出时包含上方预期模拟胶</label>
    </div>
  </div>`;
}

function drawCompactSimulatedGel(ctx, lanes, groups, ladderKey, gelPct, x, y, w, hgt) {
  const ladder = LADDERS[ladderKey] || LADDERS['1kb_plus'];
  const minBp = 80;
  const maxBp = ladderKey === '100bp' ? 2000 : 14000;
  const logMin = Math.log10(minBp);
  const logMax = Math.log10(maxBp);
  const yForBp = bp => {
    const clamped = Math.max(minBp, Math.min(maxBp, Number(bp) || 100));
    const norm = (logMax - Math.log10(clamped)) / (logMax - logMin);
    const curve = Math.pow(norm, gelPct >= 1.5 ? 0.92 : 1.0);
    return y + 12 + curve * (hgt - 20);
  };

  // Dark UV simulated gel background
  const grad = ctx.createLinearGradient(0, y, 0, y + hgt);
  grad.addColorStop(0, '#142029');
  grad.addColorStop(1, '#0b1116');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, hgt, [7, 7, 0, 0]);
  ctx.fill();
  ctx.stroke();

  const laneCount = Math.max(1, lanes.length);
  const colW = w / laneCount;

  // Group top accent bars & dividers inside simulated gel
  for (const g of groups) {
    if (!g.isEmpty) {
      const gx = x + g.start * colW;
      const gw = g.span * colW;
      ctx.fillStyle = g.theme.accent;
      ctx.fillRect(gx + 1, y + 1, Math.max(2, gw - 2), 3);
    }
  }

  lanes.forEach((lane, i) => {
    const lx = x + i * colW;
    const midX = lx + colW / 2;
    const bw = Math.max(8, Math.min(36, colW - 10));
    if (i > 0) {
      ctx.strokeStyle = lane.isGroupStart ? 'rgba(148, 163, 184, 0.36)' : 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = lane.isGroupStart ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.moveTo(lx, y + 4);
      ctx.lineTo(lx, y + hgt - 2);
      ctx.stroke();
    }
    // Well slot
    ctx.fillStyle = lane.kind === 'empty' ? '#1c262e' : '#2d404e';
    ctx.fillRect(midX - bw / 2, y + 6, bw, 3.2);

    if (lane.kind === 'ladder') {
      const keyTicks = new Set([10000, 3000, 1000, 500, 100]);
      for (const bp of ladder.bands) {
        const by = yForBp(bp);
        const bright = ladder.bright.has(bp);
        ctx.fillStyle = bright ? '#e0f7ff' : 'rgba(125, 168, 190, 0.72)';
        ctx.fillRect(midX - bw / 2, by - (bright ? 1.5 : 0.9), bw, bright ? 3 : 1.8);
        if (keyTicks.has(bp) && x >= 34) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 8.5px ui-monospace, monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(fmtBpShort(bp), x - 5, by);
        }
      }
    } else if (lane.kind !== 'empty') {
      for (const band of (lane.bands || [])) {
        const by = yForBp(band.bp);
        ctx.fillStyle = band.primary ? (lane.kind === 'digest' ? '#5ef2b8' : '#6ed6ff') : 'rgba(148, 163, 184, 0.55)';
        const bh = band.primary ? 3.4 : 2;
        ctx.fillRect(midX - bw / 2, by - bh / 2, bw, bh);
      }
    }
  });

  // Subtle top-right provenance label inside reference gel
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = '600 9px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText('预期模拟参照 · 非实拍', x + w - 6, y + 6);
}

function drawCalibrationCanvas(canvas, entry, photo, lanes, groups, mod, ui, dragActive) {
  const rotCanvas = getRotatedCanvas(entry, photo.attachment, photo.rotate90, photo.fineAngle, photo.invert);
  const rw = rotCanvas.width;
  const rh = rotCanvas.height;
  const avail = canvas.parentElement?.clientWidth || 560;
  const padLeft = 40;
  const padRight = 24;
  const maxW = Math.max(400, Math.min(700, avail - padLeft - padRight));
  const maxH = 340;
  const scale = Math.min(maxW / rw, maxH / rh, 1.5);
  const dispW = Math.round(rw * scale);
  const dispH = Math.round(rh * scale);
  const showSim = ui.calShowSim !== false;
  const simH = showSim ? 96 : 0;
  const hdrH = 52;
  const topBayH = 10 + simH + hdrH + 8;
  const padBot = 20;
  const stageW = dispW + padLeft + padRight;
  const stageH = dispH + topBayH + padBot;
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  canvas.style.width = `${stageW}px`;
  canvas.style.height = `${stageH}px`;
  canvas.width = Math.round(stageW * dpr);
  canvas.height = Math.round(stageH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.fillStyle = '#0f171d';
  ctx.fillRect(0, 0, stageW, stageH);

  const imgX = padLeft;
  const imgY = topBayH;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rotCanvas, imgX, imgY, dispW, dispH);

  const c = photo.crop || { left: 0.06, top: 0.12, right: 0.94, bottom: 0.88 };
  const cx = imgX + c.left * dispW;
  const cy = imgY + c.top * dispH;
  const cw = (c.right - c.left) * dispW;
  const ch = (c.bottom - c.top) * dispH;

  // Dim outside crop box
  ctx.fillStyle = 'rgba(7, 11, 15, 0.58)';
  ctx.fillRect(imgX, imgY, dispW, cy - imgY);
  ctx.fillRect(imgX, cy + ch, dispW, imgY + dispH - (cy + ch));
  ctx.fillRect(imgX, cy, cx - imgX, ch);
  ctx.fillRect(cx + cw, cy, imgX + dispW - (cx + cw), ch);

  // Horizontal leveling guides inside crop box
  ctx.save();
  ctx.strokeStyle = dragActive ? 'rgba(56, 189, 248, 0.48)' : 'rgba(255, 255, 255, 0.20)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (const frac of [0.12, 0.35, 0.62, 0.85]) {
    const gy = cy + ch * frac;
    ctx.beginPath();
    ctx.moveTo(cx, gy);
    ctx.lineTo(cx + cw, gy);
    ctx.stroke();
  }
  ctx.restore();

  // Reference Bay locked horizontally to [cx .. cx + cw]:
  // 1) Optional live Expected Simulated Gel strip
  const simY = 8;
  if (showSim) {
    const ladderKey = mod.config?.ladder || '1kb_plus';
    const gelPct = Number(mod.config?.gelPct) || 1.0;
    drawCompactSimulatedGel(ctx, lanes, groups, ladderKey, gelPct, cx, simY, cw, simH);
  }

  // 2) Live Two-Tier Grouped Lane Map Header directly beneath simulated gel
  const laneCount = Math.max(1, lanes.length);
  const colW = cw / laneCount;
  const hdrY = simY + simH;
  const tier1H = 26;
  const tier2H = hdrH - tier1H;
  const isDiagnostic = mod.config?.purpose === 'diagnostic';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx, hdrY, cw, hdrH);

  // Tier 1: Merged Group Banners
  for (const g of groups) {
    const gx = cx + g.start * colW;
    const gw = g.span * colW;
    ctx.fillStyle = g.theme.bg;
    ctx.fillRect(gx, hdrY, gw, tier1H);
    if (!g.isEmpty) {
      ctx.fillStyle = g.theme.accent;
      ctx.fillRect(gx, hdrY, gw, 3);
    }
    if (g.start > 0) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(gx, hdrY);
      ctx.lineTo(gx, hdrY + hdrH);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (g.isEmpty) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 9.5px system-ui, sans-serif';
      ctx.fillText('—', gx + gw / 2, hdrY + tier1H / 2 + 1);
    } else {
      ctx.fillStyle = g.theme.text;
      ctx.font = '700 10.5px system-ui, sans-serif';
      const maxCh = Math.max(3, Math.floor((gw - 4) / 6.5));
      const labelTxt = g.bp && gw >= 62 ? `${g.title} · ${g.bp}` : g.title;
      const clipped = labelTxt.length > maxCh ? labelTxt.slice(0, maxCh - 1) + '…' : labelTxt;
      ctx.fillText(clipped, gx + gw / 2, hdrY + tier1H / 2 + 1.5);
    }
  }

  // Horizontal rule between Tier 1 and Tier 2
  ctx.strokeStyle = '#d5e1e8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, hdrY + tier1H);
  ctx.lineTo(cx + cw, hdrY + tier1H);
  ctx.stroke();

  // Tier 2: Per-lane L# + temp/colony + vertical guide rays descending straight into crop box
  lanes.forEach((lane, i) => {
    const lx = cx + i * colW;
    const midX = lx + colW / 2;
    if (i > 0) {
      if (!lane.isGroupStart) {
        ctx.strokeStyle = '#e2ebf0';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(lx, hdrY + tier1H);
        ctx.lineTo(lx, hdrY + hdrH);
        ctx.stroke();
      }
      // Vertical alignment ray from header bottom down through the crop box!
      ctx.save();
      ctx.strokeStyle = lane.isGroupStart ? 'rgba(56, 189, 248, 0.58)' : 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = lane.isGroupStart ? 1.2 : 0.9;
      ctx.setLineDash(lane.isGroupStart ? [4, 3] : [2, 4]);
      ctx.beginPath();
      ctx.moveTo(lx, hdrY + hdrH);
      ctx.lineTo(lx, cy + ch);
      ctx.stroke();
      ctx.restore();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (lane.kind === 'empty') {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 9px system-ui, sans-serif';
      ctx.fillText('空孔', midX, hdrY + tier1H + tier2H / 2);
    } else {
      ctx.fillStyle = '#64748b';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.fillText(`L${i + 1}`, midX, hdrY + tier1H + 8);
      const sub = lane.kind === 'ladder' ? 'M' : (isDiagnostic ? lane.label : (lane.sub || ''));
      if (sub) {
        ctx.fillStyle = '#1e293b';
        ctx.font = '600 9px system-ui, sans-serif';
        const maxCh = Math.max(3, Math.floor((colW - 2) / 5.8));
        ctx.fillText(sub.length > maxCh ? sub.slice(0, maxCh - 1) + '…' : sub, midX, hdrY + tier1H + 19);
      }
    }
  });

  // Outer blue guide rails connecting Reference Bay left/right directly down to crop box
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(cx, hdrY, cw, hdrH);
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(cx, hdrY + hdrH);
  ctx.lineTo(cx, cy);
  ctx.moveTo(cx + cw, hdrY + hdrH);
  ctx.lineTo(cx + cw, cy);
  ctx.stroke();
  ctx.restore();

  // Crop rectangle border & handles
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx, cy, cw, ch);

  const handles = [
    { k: 'nw', x: cx, y: cy },
    { k: 'n', x: cx + cw / 2, y: cy },
    { k: 'ne', x: cx + cw, y: cy },
    { k: 'e', x: cx + cw, y: cy + ch / 2 },
    { k: 'se', x: cx + cw, y: cy + ch },
    { k: 's', x: cx + cw / 2, y: cy + ch },
    { k: 'sw', x: cx, y: cy + ch },
    { k: 'w', x: cx, y: cy + ch / 2 },
  ];
  for (const pt of handles) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  return { imgX, imgY, dispW, dispH, cx, cy, cw, ch, handles };
}

function drawOnGelMark(ctx, mark, gx, gy, gw, gh, selected) {
  const color = mark.color || '#34d399';
  const x = gx + mark.x * gw;
  const y = gy + mark.y * gh;
  ctx.save();
  if (mark.kind === 'cutbox') {
    const bw = (mark.w || 0.08) * gw;
    const bh = (mark.h || 0.06) * gh;
    const bx = x - bw / 2;
    const by = y - bh / 2;
    ctx.fillStyle = color + '22';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = color;
    ctx.lineWidth = selected ? 2.6 : 2;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);
    if (mark.label) {
      drawPillTag(ctx, bx + bw / 2, by - 11, mark.label, color, 'center');
    }
    ctx.restore();
    return { hitX: bx - 4, hitY: by - 4, hitW: bw + 8, hitH: bh + 8 };
  }

  // Local directional arrow pointer pointing cleanly at the band (triangle tip at x, y)
  ctx.fillStyle = color;
  ctx.strokeStyle = '#091015';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 11, y - 5.5);
  ctx.lineTo(x + 11, y + 5.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (selected) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.stroke();
  }

  let hitW = 22;
  if (mark.label) {
    const pw = drawPillTag(ctx, x + 14, y, mark.label, color, 'left');
    hitW = 16 + pw;
  }
  ctx.restore();
  return { hitX: x - 8, hitY: y - 12, hitW: hitW + 8, hitH: 24 };
}

function drawPillTag(ctx, x, y, text, color, align = 'left') {
  ctx.save();
  ctx.font = '700 11px system-ui, sans-serif';
  const tw = ctx.measureText(text).width;
  const padX = 6;
  const pw = tw + padX * 2;
  const ph = 18;
  const rx = align === 'center' ? x - pw / 2 : x;
  const ry = y - ph / 2;
  ctx.fillStyle = 'rgba(10, 16, 22, 0.84)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(rx, ry, pw, ph, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rx + padX, y + 0.5);
  ctx.restore();
  return pw;
}

function drawRealGelCanvas(canvas, entry, photo, lanes, ui, trackW) {
  const totalW = LEFT_PAD + trackW + RIGHT_PAD;
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  if (ui.showRaw) {
    const ratio = entry.width / entry.height;
    const drawW = trackW;
    const drawH = Math.max(180, Math.min(520, Math.round(drawW / ratio)));
    const totalH = drawH + 16;
    canvas.style.width = `${totalW}px`;
    canvas.style.height = `${totalH}px`;
    canvas.width = Math.round(totalW * dpr);
    canvas.height = Math.round(totalH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b1014';
    ctx.fillRect(0, 0, totalW, totalH);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(entry.img, LEFT_PAD, 8, drawW, drawH);
    return { gx: LEFT_PAD, gy: 8, gw: drawW, gh: drawH, tickHits: [], markHits: [] };
  }

  const rotCanvas = getRotatedCanvas(entry, photo.attachment, photo.rotate90, photo.fineAngle, photo.invert);
  const c = photo.crop || { left: 0, top: 0, right: 1, bottom: 1 };
  const sx = c.left * rotCanvas.width;
  const sy = c.top * rotCanvas.height;
  const sw = Math.max(8, (c.right - c.left) * rotCanvas.width);
  const sh = Math.max(8, (c.bottom - c.top) * rotCanvas.height);

  const aspect = sw / sh;
  const gelH = Math.max(150, Math.min(280, Math.round(trackW / aspect)));
  const topPad = 4;
  const botPad = 10;
  const totalH = topPad + gelH + botPad;

  canvas.style.width = `${totalW}px`;
  canvas.style.height = `${totalH}px`;
  canvas.width = Math.round(totalW * dpr);
  canvas.height = Math.round(totalH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, totalW, totalH);

  // Draw cropped & leveled real gel image at exact [LEFT_PAD, topPad, trackW, gelH]
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(LEFT_PAD, topPad, trackW, gelH, [0, 0, 8, 8]);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rotCanvas, sx, sy, sw, sh, LEFT_PAD, topPad, trackW, gelH);

  // Subtle vertical lane separators (stronger at group boundaries) & highlighted excised/screened lanes
  const colW = trackW / Math.max(1, lanes.length);
  lanes.forEach((lane, i) => {
    const lx = LEFT_PAD + i * colW;
    if (i > 0) {
      if (lane.isGroupStart) {
        ctx.strokeStyle = photo.invert ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.26)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = photo.invert ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.11)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2, 4]);
      }
      ctx.beginPath();
      ctx.moveTo(lx, topPad);
      ctx.lineTo(lx, topPad + gelH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (lane.excised || lane.screenOk) {
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(lx + 1.5, topPad + 1.5, colW - 3, gelH - 3);
      ctx.setLineDash([]);
    } else if (lane.sentSeq) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(lx + 1.5, topPad + 1.5, colW - 3, gelH - 3);
      ctx.setLineDash([]);
    }
  });
  ctx.restore();

  // Crisp border around real gel photo
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(LEFT_PAD, topPad, trackW, gelH, [0, 0, 8, 8]);
  ctx.stroke();

  // Left manual Ladder ruler ticks (only user-placed ticks!)
  const tickHits = [];
  const ticks = photo.rulerTicks || [];
  if (ticks.length) {
    ctx.font = '700 11px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tk of ticks) {
      const ty = topPad + tk.y * gelH;
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(LEFT_PAD - 9, ty);
      ctx.lineTo(LEFT_PAD + 3, ty);
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.fillText(tk.label, LEFT_PAD - 13, ty + 0.5);
      tickHits.push({ id: tk.id, y: ty });
    }
  } else if (ui.tool === 'ruler') {
    ctx.fillStyle = '#64748b';
    ctx.font = '500 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('点胶标尺', LEFT_PAD / 2, topPad + 24);
  }

  // On-gel local band marks
  const markHits = [];
  for (const mk of (photo.marks || [])) {
    const isSel = ui.tool === 'mark' && ui.selectedMarkId === mk.id;
    const box = drawOnGelMark(ctx, mk, LEFT_PAD, topPad, trackW, gelH, isSel);
    markHits.push({ id: mk.id, ...box });
  }

  return { gx: LEFT_PAD, gy: topPad, gw: trackW, gh: gelH, tickHits, markHits };
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function svgStringToImage(svgText) {
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    return await loadImageElement(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function exportGelFigure(format, plan, mod, lanes, groups, entry, ui) {
  const photo = mod.exec?.gelPhoto;
  if (!photo || !entry) return;
  const cfg = mod.config || {};
  const ladder = LADDERS[cfg.ladder || '1kb_plus'] || LADDERS['1kb_plus'];
  const gelPct = Number(cfg.gelPct) || 1.0;
  const isDiagnostic = cfg.purpose === 'diagnostic';
  const trackW = Math.max(620, lanes.length * 86);
  const leftM = 68;
  const rightM = 18;
  const totalW = leftM + trackW + rightM;
  const titleH = 38;
  const simH = ui.exportWithSim ? 196 : 0;
  const tier1H = 34;
  const tier2H = 34;
  const headH = tier1H + tier2H;

  const hiCrop = getHighResCroppedCanvas(entry, photo);
  const realH = Math.max(200, Math.min(480, Math.round(trackW / (hiCrop.width / hiCrop.height))));
  const footH = 44;
  const totalH = titleH + simH + headH + realH + footH;
  const colW = trackW / Math.max(1, lanes.length);

  const rotTxt = `rotate ${photo.rotate90 || 0}°, level ${(photo.fineAngle || 0) >= 0 ? '+' : ''}${Number(photo.fineAngle || 0).toFixed(1)}°${photo.invert ? ', inverted display' : ''}`;
  const caption = `${plan.title} / ${mod.title}${mod.day ? ' (' + mod.day + ')' : ''}  |  Raw: ${photo.originalName}  |  ${ladder.name} (${gelPct}% agarose)  |  Display: ${rotTxt}`;
  const stem = photo.originalName.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'gel';

  if (format === 'svg') {
    const realDataUrl = hiCrop.toDataURL('image/png');
    const simSvg = ui.exportWithSim
      ? renderSimulatedGel(lanes, cfg.ladder || '1kb_plus', gelPct, { hideHeader: true, compact: true, leftPad: leftM, rightPad: rightM, trackW, gelH: 158 })
      : '';
    const simInner = simSvg
      ? `<g transform="translate(0,${titleH})">${simSvg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</g>`
      : '';
    const headY = titleH + simH;
    const realY = headY + headH;

    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">`,
      `<style>
        .gel-bp{font:600 10px ui-monospace,monospace;fill:#52616b}
        .gel-band-label{font:600 9.5px ui-monospace,monospace;fill:#e2f8ff}
        .gel-band-label.stuffer{fill:#9fb3c0;font-weight:400}
        .gel-foot{font:500 10px Arial,sans-serif;fill:#64748b}
      </style>`,
      `<rect width="100%" height="100%" fill="#ffffff"/>`,
      `<text x="${leftM}" y="24" font-family="Arial,sans-serif" font-size="14" font-weight="700" fill="#0f172a">${h(plan.title)} · ${h(mod.title)}${ui.exportWithSim ? ' (Expected vs. Actual Gel)' : ' (Calibrated Gel)'}</text>`,
      simInner,
      `<rect x="${leftM}" y="${headY}" width="${trackW}" height="${headH}" fill="#ffffff" stroke="#cbd5e1"/>`,
    ];
    for (const g of groups) {
      const gx = leftM + g.start * colW;
      const gw = g.span * colW;
      parts.push(`<rect x="${gx}" y="${headY}" width="${gw}" height="${tier1H}" fill="${g.theme.bg}"/>`);
      if (!g.isEmpty) parts.push(`<rect x="${gx}" y="${headY}" width="${gw}" height="3.5" fill="${g.theme.accent}"/>`);
      if (g.start > 0) parts.push(`<line x1="${gx}" y1="${headY}" x2="${gx}" y2="${headY + headH}" stroke="#cbd5e1" stroke-width="1.3"/>`);
      if (g.isEmpty) {
        parts.push(`<text x="${gx + gw / 2}" y="${headY + 20}" text-anchor="middle" font-family="Arial,sans-serif" font-size="10.5" fill="#94a3b8">—</text>`);
      } else {
        parts.push(`<text x="${gx + gw / 2}" y="${headY + 15}" text-anchor="middle" font-family="Arial,sans-serif" font-size="11.5" font-weight="700" fill="${g.theme.text}">${h(g.title)}</text>`);
        if (g.bp) parts.push(`<text x="${gx + gw / 2}" y="${headY + 28}" text-anchor="middle" font-family="ui-monospace,monospace" font-size="9.5" fill="${g.theme.text}" opacity="0.82">${h(g.bp)}</text>`);
      }
    }
    parts.push(`<line x1="${leftM}" y1="${headY + tier1H}" x2="${leftM + trackW}" y2="${headY + tier1H}" stroke="#d5e1e8"/>`);
    lanes.forEach((lane, i) => {
      const lx = leftM + i * colW;
      const cx = lx + colW / 2;
      if (i > 0 && !lane.isGroupStart) parts.push(`<line x1="${lx}" y1="${headY + tier1H}" x2="${lx}" y2="${headY + headH}" stroke="#e2ebf0" stroke-dasharray="2 2"/>`);
      if (lane.kind === 'empty') {
        parts.push(`<text x="${cx}" y="${headY + tier1H + 20}" text-anchor="middle" font-family="Arial,sans-serif" font-size="10.5" fill="#94a3b8">Empty</text>`);
      } else {
        const badge = (!isDiagnostic && lane.excised) ? ' [Cut]' : `${lane.screenOk ? ' ✓' : ''}${lane.sentSeq ? ' ○' : ''}`;
        const sub = lane.kind === 'ladder' ? 'Ladder' : (isDiagnostic ? lane.label : (lane.sub || ''));
        parts.push(`<text x="${cx}" y="${headY + tier1H + 13}" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" font-weight="700" fill="${lane.excised || lane.screenOk ? '#047857' : '#64748b'}">L${i + 1}${h(badge)}</text>`);
        if (sub) parts.push(`<text x="${cx}" y="${headY + tier1H + 26}" text-anchor="middle" font-family="Arial,sans-serif" font-size="10.5" font-weight="600" fill="#1e293b">${h(sub.slice(0, 14))}</text>`);
      }
    });
    parts.push(`<image x="${leftM}" y="${realY}" width="${trackW}" height="${realH}" preserveAspectRatio="none" href="${realDataUrl}"/>`);
    parts.push(`<rect x="${leftM}" y="${realY}" width="${trackW}" height="${realH}" fill="none" stroke="#cbd5e1"/>`);
    for (const tk of (photo.rulerTicks || [])) {
      const ty = realY + tk.y * realH;
      parts.push(`<line x1="${leftM - 10}" y1="${ty.toFixed(1)}" x2="${leftM + 3}" y2="${ty.toFixed(1)}" stroke="#0f766e" stroke-width="1.8"/>`);
      parts.push(`<text x="${leftM - 14}" y="${(ty + 3.5).toFixed(1)}" text-anchor="end" font-family="ui-monospace,monospace" font-size="11" font-weight="700" fill="#0f172a">${h(tk.label)}</text>`);
    }
    for (const mk of (photo.marks || [])) {
      const mx = leftM + mk.x * trackW;
      const my = realY + mk.y * realH;
      const col = mk.color || '#34d399';
      if (mk.kind === 'cutbox') {
        const bw = (mk.w || 0.08) * trackW;
        const bh = (mk.h || 0.06) * realH;
        parts.push(`<rect x="${(mx - bw / 2).toFixed(1)}" y="${(my - bh / 2).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-width="2" stroke-dasharray="5 3"/>`);
        if (mk.label) parts.push(`<text x="${mx.toFixed(1)}" y="${(my - bh / 2 - 5).toFixed(1)}" text-anchor="middle" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="${col}">${h(mk.label)}</text>`);
      } else {
        parts.push(`<polygon points="${mx.toFixed(1)},${my.toFixed(1)} ${(mx + 11).toFixed(1)},${(my - 5.5).toFixed(1)} ${(mx + 11).toFixed(1)},${(my + 5.5).toFixed(1)}" fill="${col}" stroke="#091015" stroke-width="1.2"/>`);
        if (mk.label) parts.push(`<text x="${(mx + 15).toFixed(1)}" y="${(my + 4).toFixed(1)}" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="${col}">${h(mk.label)}</text>`);
      }
    }
    parts.push(`<text x="${leftM}" y="${totalH - 16}" font-family="Arial,sans-serif" font-size="10.5" fill="#475569">${h(caption)}</text>`);
    parts.push('</svg>');
    downloadBlob(new Blob([parts.join('\n')], { type: 'image/svg+xml' }), `${stem}-calibrated.svg`);
    return;
  }

  // High-resolution PNG export (2× scale)
  const scale = 2;
  const out = document.createElement('canvas');
  out.width = totalW * scale;
  out.height = totalH * scale;
  const ctx = out.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, totalW, totalH);

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillText(`${plan.title} · ${mod.title}${ui.exportWithSim ? ' (Expected vs. Actual Gel)' : ' (Calibrated Gel)'}`, leftM, 24);

  if (ui.exportWithSim) {
    const simSvg = renderSimulatedGel(lanes, cfg.ladder || '1kb_plus', gelPct, { hideHeader: true, compact: true, leftPad: leftM, rightPad: rightM, trackW, gelH: 158 });
    const styledSvg = simSvg.replace('<defs>', `<style>.gel-bp{font:600 10px monospace;fill:#52616b}.gel-band-label{font:600 9.5px monospace;fill:#e2f8ff}.gel-band-label.stuffer{fill:#9fb3c0}.gel-foot{font:500 10px sans-serif;fill:#64748b}</style><defs>`);
    const simImg = await svgStringToImage(styledSvg);
    ctx.drawImage(simImg, 0, titleH, totalW, simH);
  }

  const headY = titleH + simH;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(leftM, headY, trackW, headH);
  for (const g of groups) {
    const gx = leftM + g.start * colW;
    const gw = g.span * colW;
    ctx.fillStyle = g.theme.bg;
    ctx.fillRect(gx, headY, gw, tier1H);
    if (!g.isEmpty) {
      ctx.fillStyle = g.theme.accent;
      ctx.fillRect(gx, headY, gw, 3.5);
    }
    if (g.start > 0) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(gx, headY);
      ctx.lineTo(gx, headY + headH);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (g.isEmpty) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10.5px system-ui, sans-serif';
      ctx.fillText('—', gx + gw / 2, headY + tier1H / 2 + 1);
    } else {
      ctx.fillStyle = g.theme.text;
      ctx.font = '700 11.5px system-ui, sans-serif';
      ctx.fillText(g.title, gx + gw / 2, headY + 14);
      if (g.bp) {
        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.fillText(g.bp, gx + gw / 2, headY + 27);
      }
    }
  }
  ctx.strokeStyle = '#d5e1e8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(leftM, headY + tier1H);
  ctx.lineTo(leftM + trackW, headY + tier1H);
  ctx.stroke();

  lanes.forEach((lane, i) => {
    const lx = leftM + i * colW;
    const cx = lx + colW / 2;
    if (i > 0 && !lane.isGroupStart) {
      ctx.save();
      ctx.strokeStyle = '#e2ebf0';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(lx, headY + tier1H);
      ctx.lineTo(lx, headY + headH);
      ctx.stroke();
      ctx.restore();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (lane.kind === 'empty') {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10.5px system-ui, sans-serif';
      ctx.fillText('Empty', cx, headY + tier1H + tier2H / 2);
    } else {
      const badge = (!isDiagnostic && lane.excised) ? ' ✂' : `${lane.screenOk ? ' ✓' : ''}${lane.sentSeq ? ' ○' : ''}`;
      const sub = lane.kind === 'ladder' ? 'Ladder' : (isDiagnostic ? lane.label : (lane.sub || ''));
      ctx.fillStyle = lane.excised || lane.screenOk ? '#047857' : '#64748b';
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.fillText(`L${i + 1}${badge}`, cx, headY + tier1H + 11);
      if (sub) {
        ctx.fillStyle = '#1e293b';
        ctx.font = '600 10.5px system-ui, sans-serif';
        ctx.fillText(sub.slice(0, 14), cx, headY + tier1H + 24);
      }
    }
  });
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(leftM, headY, trackW, headH);

  const realY = headY + headH;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(hiCrop, leftM, realY, trackW, realH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.strokeRect(leftM, realY, trackW, realH);

  // Ticks
  ctx.font = '700 11px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const tk of (photo.rulerTicks || [])) {
    const ty = realY + tk.y * realH;
    ctx.strokeStyle = '#0f766e';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(leftM - 10, ty);
    ctx.lineTo(leftM + 3, ty);
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.fillText(tk.label, leftM - 14, ty + 0.5);
  }
  for (const mk of (photo.marks || [])) {
    drawOnGelMark(ctx, mk, leftM, realY, trackW, realH, false);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#475569';
  ctx.font = '500 10.5px system-ui, sans-serif';
  ctx.fillText(caption, leftM, totalH - 16);

  const blob = await new Promise(resolve => out.toBlob(resolve, 'image/png'));
  if (blob) downloadBlob(blob, `${stem}-calibrated.png`);
}

function advanceNextTick(ui, photo, ladderKey) {
  const ladder = LADDERS[ladderKey] || LADDERS['1kb_plus'];
  const placed = new Set((photo.rulerTicks || []).map(t => t.label));
  const next = ladder.quickTicks.find(lbl => !placed.has(lbl));
  if (next) ui.activeTick = next;
}

export function mountGelStudios(container, wbState, helpers) {
  if (!wbState?.plan) return;
  const plan = wbState.plan;
  const ro = wbState.mode === 'original';

  for (const host of container.querySelectorAll('[data-gel-studio]')) {
    const modId = host.dataset.gelStudio;
    const mod = plan.modules.find(m => m.id === modId);
    if (!mod) continue;
    const isDiagnostic = mod.config?.purpose === 'diagnostic';
    const rawLanes = isDiagnostic ? computeDiagnosticGelLanes(plan, mod).lanes : computeGelLanes(plan, mod);
    const { groups, decorated: lanes } = buildLaneGroups(rawLanes, isDiagnostic);
    const ladderKey = mod.config?.ladder || '1kb_plus';
    const trackW = computeTrackW(lanes.length);
    const totalW = LEFT_PAD + trackW + RIGHT_PAD;
    const stackInner = host.querySelector('.gel-stack-inner');
    if (stackInner) stackInner.style.width = `${totalW}px`;
    for (const gCell of host.querySelectorAll('[data-gspan]')) {
      const sp = Number(gCell.dataset.gspan) || 1;
      if (sp > 12) gCell.style.flex = `${sp} 1 0`;
    }
    const photo = mod.exec?.gelPhoto || null;
    const ui = getUi(modId, photo, ladderKey);

    // Empty lane spacer actions
    host.querySelector('[data-gs-add-empty]')?.addEventListener('click', () => {
      if (ro) return;
      const sel = host.querySelector('[data-gs-empty-after]');
      const afterId = sel?.value || 'ladder';
      mod.config.emptyAfter = Array.isArray(mod.config.emptyAfter) ? mod.config.emptyAfter : [];
      if (mod.config.emptyAfter.length >= 16) return helpers.notify('空泳道占位最多 16 个。', true);
      mod.config.emptyAfter.push(afterId);
      helpers.markDirty();
      helpers.redraw();
    });
    for (const delBtn of host.querySelectorAll('[data-gs-del-empty]')) {
      delBtn.addEventListener('click', () => {
        if (ro) return;
        const [afterId] = delBtn.dataset.gsDelEmpty.split(':');
        const list = mod.config.emptyAfter || [];
        const idx = list.indexOf(afterId);
        if (idx >= 0) {
          list.splice(idx, 1);
          helpers.markDirty();
          helpers.redraw();
        }
      });
    }

    // Diagnostic screening badges directly on shared header
    for (const btn of host.querySelectorAll('[data-gs-cand]')) {
      btn.addEventListener('click', () => {
        if (ro) return;
        const [miniModId, cid, candId, field] = btn.dataset.gsCand.split(':');
        const miniMod = plan.modules.find(m => m.id === miniModId);
        const cand = miniMod?.exec?.candidates?.[cid]?.find(x => x.id === candId);
        if (!cand) return;
        cand[field] = !cand[field];
        helpers.markDirty();
        helpers.redraw();
      });
    }

    // Upload file handler (click or drag & drop)
    const handleFile = async file => {
      if (!file || ro) return;
      try {
        helpers.notify('正在上传并校验实拍胶图原件…');
        const meta = await helpers.uploadImage(file);
        mod.exec = mod.exec || {};
        mod.exec.gelPhoto = defaultPhotoMeta(meta);
        ui.tool = 'calibrate';
        ui.showRaw = false;
        ui.selectedMarkId = null;
        helpers.markDirty();
        helpers.redraw();
        helpers.notify(`已保存原图 ${meta.originalName}，请拖动裁剪框对齐表头。`);
      } catch (err) {
        helpers.notify(err.message || '上传实拍胶图失败。', true);
      }
    };

    const fileInput = host.querySelector('[data-gs-file]');
    host.querySelector('[data-gs-pick]')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (f) handleFile(f);
    });
    const dz = host.querySelector('[data-gs-dropzone]');
    if (dz) {
      dz.addEventListener('dragover', ev => { ev.preventDefault(); dz.classList.add('drag-over'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
      dz.addEventListener('drop', ev => {
        ev.preventDefault();
        dz.classList.remove('drag-over');
        const f = ev.dataTransfer?.files?.[0];
        if (f) handleFile(f);
      });
    }

    if (!photo) continue;

    // Toolbar controls
    for (const tb of host.querySelectorAll('[data-gs-tool]')) {
      tb.addEventListener('click', () => {
        ui.tool = tb.dataset.gsTool;
        if (ui.tool !== 'view') ui.showRaw = false;
        if (ui.tool !== 'mark') ui.selectedMarkId = null;
        helpers.redraw();
      });
    }
    host.querySelector('[data-gs-toggle-sim]')?.addEventListener('click', () => {
      ui.showSim = !ui.showSim;
      helpers.redraw();
    });
    host.querySelector('[data-gs-raw]')?.addEventListener('click', () => {
      ui.showRaw = !ui.showRaw;
      if (ui.showRaw) ui.tool = 'view';
      helpers.redraw();
    });
    host.querySelector('[data-gs-invert]')?.addEventListener('click', () => {
      photo.invert = !photo.invert;
      helpers.markDirty();
      helpers.redraw();
    });
    host.querySelector('[data-gs-remove]')?.addEventListener('click', () => {
      if (ro) return;
      mod.exec.gelPhoto = null;
      ui.tool = 'view';
      helpers.markDirty();
      helpers.redraw();
    });
    host.querySelector('[data-gs-exp-sim]')?.addEventListener('change', ev => {
      ui.exportWithSim = ev.target.checked;
    });

    // Ruler sub-bar controls
    for (const chip of host.querySelectorAll('[data-gs-pick-tick]')) {
      chip.addEventListener('click', () => {
        ui.activeTick = chip.dataset.gsPickTick;
        ui.customTick = '';
        helpers.redraw();
      });
    }
    host.querySelector('[data-gs-custom-tick]')?.addEventListener('input', ev => {
      ui.customTick = ev.target.value;
      if (ui.customTick.trim()) ui.activeTick = ui.customTick.trim();
    });
    for (const delTk of host.querySelectorAll('[data-gs-del-tick]')) {
      delTk.addEventListener('click', () => {
        const tid = delTk.dataset.gsDelTick;
        photo.rulerTicks = (photo.rulerTicks || []).filter(t => t.id !== tid);
        helpers.markDirty();
        helpers.redraw();
      });
    }

    // Mark sub-bar controls
    for (const kb of host.querySelectorAll('[data-gs-mkind]')) {
      kb.addEventListener('click', () => {
        ui.markKind = kb.dataset.gsMkind;
        ui.selectedMarkId = null;
        helpers.redraw();
      });
    }
    host.querySelector('[data-gs-mlabel]')?.addEventListener('input', ev => {
      const val = ev.target.value;
      const sel = (photo.marks || []).find(m => m.id === ui.selectedMarkId);
      if (sel) {
        sel.label = val;
        helpers.markDirty();
        repaintLive();
      } else {
        ui.markLabel = val;
      }
    });
    for (const cb of host.querySelectorAll('[data-gs-mcolor]')) {
      cb.addEventListener('click', () => {
        const col = cb.dataset.gsMcolor;
        const sel = (photo.marks || []).find(m => m.id === ui.selectedMarkId);
        if (sel) {
          sel.color = col;
          helpers.markDirty();
        } else {
          ui.markColor = col;
        }
        helpers.redraw();
      });
    }
    host.querySelector('[data-gs-del-mark]')?.addEventListener('click', () => {
      const mid = host.querySelector('[data-gs-del-mark]').dataset.gsDelMark;
      photo.marks = (photo.marks || []).filter(m => m.id !== mid);
      ui.selectedMarkId = null;
      helpers.markDirty();
      helpers.redraw();
    });

    // Load attachment image asynchronously & wire live canvas interaction
    let loadedEntry = null;
    let lastGeom = null;

    const repaintLive = (dragActive = false) => {
      if (!loadedEntry) return;
      const calCanvas = host.querySelector('[data-gs-cal-canvas]');
      if (calCanvas) {
        lastGeom = drawCalibrationCanvas(calCanvas, loadedEntry, photo, lanes, groups, mod, ui, dragActive);
        return;
      }
      const realCanvas = host.querySelector('[data-gs-real-canvas]');
      if (realCanvas) {
        lastGeom = drawRealGelCanvas(realCanvas, loadedEntry, photo, lanes, ui, trackW);
      }
    };

    // Calibration bar controls
    for (const rb of host.querySelectorAll('[data-gs-rot]')) {
      rb.addEventListener('click', () => {
        const delta = Number(rb.dataset.gsRot) || 0;
        photo.rotate90 = (((photo.rotate90 || 0) + delta) % 360 + 360) % 360;
        helpers.markDirty();
        repaintLive(false);
      });
    }
    const angleInput = host.querySelector('[data-gs-angle]');
    const angleOut = host.querySelector('[data-gs-angle-val]');
    angleInput?.addEventListener('input', () => {
      photo.fineAngle = Math.round(angleInput.valueAsNumber * 10) / 10;
      if (angleOut) angleOut.textContent = `${photo.fineAngle >= 0 ? '+' : ''}${photo.fineAngle.toFixed(1)}°`;
      helpers.markDirty();
      repaintLive(true);
    });
    angleInput?.addEventListener('change', () => repaintLive(false));
    host.querySelector('[data-gs-angle-zero]')?.addEventListener('click', () => {
      photo.fineAngle = 0;
      if (angleInput) angleInput.value = '0';
      if (angleOut) angleOut.textContent = '+0.0°';
      helpers.markDirty();
      repaintLive(false);
    });
    host.querySelector('[data-gs-cal-sim]')?.addEventListener('change', ev => {
      ui.calShowSim = ev.target.checked;
      repaintLive(false);
    });
    host.querySelector('[data-gs-reset-crop]')?.addEventListener('click', () => {
      photo.crop = { left: 0.04, top: 0.08, right: 0.96, bottom: 0.92 };
      helpers.markDirty();
      repaintLive(false);
    });
    host.querySelector('[data-gs-done-cal]')?.addEventListener('click', () => {
      photo.calibrated = true;
      ui.tool = 'view';
      helpers.markDirty();
      helpers.redraw();
    });

    // Download byte-identical raw original & export labeled PNG/SVG
    host.querySelector('[data-gs-download-raw]')?.addEventListener('click', async () => {
      try {
        const entry = loadedEntry || await fetchAttachmentImage(photo.attachment, photo.mime, helpers.authHeaders);
        downloadBlob(entry.blob, photo.originalName);
      } catch (err) {
        helpers.notify(err.message || '下载原图失败。', true);
      }
    });
    for (const exBtn of host.querySelectorAll('[data-gs-export]')) {
      exBtn.addEventListener('click', async () => {
        try {
          const entry = loadedEntry || await fetchAttachmentImage(photo.attachment, photo.mime, helpers.authHeaders);
          await exportGelFigure(exBtn.dataset.gsExport, plan, mod, lanes, groups, entry, ui);
          helpers.notify(`已导出${exBtn.dataset.gsExport.toUpperCase()} 对照图。`);
        } catch (err) {
          helpers.notify(err.message || '导出图片失败。', true);
        }
      });
    }

    // Wire interactive pointer dragging on calibration canvas
    const calCanvas = host.querySelector('[data-gs-cal-canvas]');
    if (calCanvas && !ro) {
      let drag = null;
      const toLocal = ev => {
        const rect = calCanvas.getBoundingClientRect();
        return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      };
      const hitCrop = pt => {
        if (!lastGeom) return null;
        for (const hpt of lastGeom.handles) {
          if (Math.hypot(pt.x - hpt.x, pt.y - hpt.y) <= 11) return hpt.k;
        }
        const { cx, cy, cw, ch } = lastGeom;
        const edgeTol = 8;
        if (pt.y >= cy - edgeTol && pt.y <= cy + ch + edgeTol) {
          if (Math.abs(pt.x - cx) <= edgeTol) return 'w';
          if (Math.abs(pt.x - (cx + cw)) <= edgeTol) return 'e';
        }
        if (pt.x >= cx - edgeTol && pt.x <= cx + cw + edgeTol) {
          if (Math.abs(pt.y - cy) <= edgeTol) return 'n';
          if (Math.abs(pt.y - (cy + ch)) <= edgeTol) return 's';
        }
        if (pt.x > cx && pt.x < cx + cw && pt.y > cy && pt.y < cy + ch) return 'move';
        return null;
      };
      const cursorFor = k => ({
        nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
        n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move',
      }[k] || 'default');

      calCanvas.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || !lastGeom) return;
        const pt = toLocal(ev);
        const kind = hitCrop(pt);
        if (!kind) return;
        ev.preventDefault();
        calCanvas.setPointerCapture(ev.pointerId);
        drag = { id: ev.pointerId, kind, start: pt, base: { ...photo.crop } };
        repaintLive(true);
      });
      calCanvas.addEventListener('pointermove', ev => {
        const pt = toLocal(ev);
        if (!drag) {
          calCanvas.style.cursor = cursorFor(hitCrop(pt));
          return;
        }
        if (drag.id !== ev.pointerId || !lastGeom) return;
        const dx = (pt.x - drag.start.x) / lastGeom.dispW;
        const dy = (pt.y - drag.start.y) / lastGeom.dispH;
        const b = drag.base;
        const minSpan = 0.08;
        let { left, top, right, bottom } = b;
        if (drag.kind === 'move') {
          const w = b.right - b.left;
          const hgt = b.bottom - b.top;
          left = clamp(b.left + dx, 0, 1 - w);
          top = clamp(b.top + dy, 0, 1 - hgt);
          right = left + w;
          bottom = top + hgt;
        } else {
          if (drag.kind.includes('w')) left = clamp(b.left + dx, 0, b.right - minSpan);
          if (drag.kind.includes('e')) right = clamp(b.right + dx, b.left + minSpan, 1);
          if (drag.kind.includes('n')) top = clamp(b.top + dy, 0, b.bottom - minSpan);
          if (drag.kind.includes('s')) bottom = clamp(b.bottom + dy, b.top + minSpan, 1);
        }
        photo.crop = {
          left: Math.round(left * 10000) / 10000,
          top: Math.round(top * 10000) / 10000,
          right: Math.round(right * 10000) / 10000,
          bottom: Math.round(bottom * 10000) / 10000,
        };
        helpers.markDirty();
        repaintLive(true);
      });
      const stopDrag = ev => {
        if (!drag || drag.id !== ev.pointerId) return;
        if (calCanvas.hasPointerCapture(drag.id)) calCanvas.releasePointerCapture(drag.id);
        drag = null;
        repaintLive(false);
      };
      calCanvas.addEventListener('pointerup', stopDrag);
      calCanvas.addEventListener('pointercancel', stopDrag);
    }

    // Wire interactive ruler tick placement/dragging & on-gel mark placement/dragging
    const realCanvas = host.querySelector('[data-gs-real-canvas]');
    if (realCanvas && !ro && !ui.showRaw) {
      let drag = null;
      const toLocal = ev => {
        const rect = realCanvas.getBoundingClientRect();
        return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      };
      realCanvas.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || !lastGeom) return;
        const pt = toLocal(ev);
        const { gx, gy, gw, gh, tickHits, markHits } = lastGeom;

        // Check existing tick hit (draggable in ruler or view mode)
        const hitTk = tickHits.find(t => pt.x <= gx + 10 && Math.abs(pt.y - t.y) <= 10);
        if (hitTk) {
          ev.preventDefault();
          realCanvas.setPointerCapture(ev.pointerId);
          drag = { id: ev.pointerId, kind: 'tick', targetId: hitTk.id };
          return;
        }

        // Check existing on-gel mark hit
        const hitMk = [...markHits].reverse().find(m => pt.x >= m.hitX && pt.x <= m.hitX + m.hitW && pt.y >= m.hitY && pt.y <= m.hitY + m.hitH);
        if (hitMk) {
          ev.preventDefault();
          ui.selectedMarkId = hitMk.id;
          const mk = (photo.marks || []).find(m => m.id === hitMk.id);
          realCanvas.setPointerCapture(ev.pointerId);
          drag = { id: ev.pointerId, kind: 'mark', targetId: hitMk.id, start: pt, baseX: mk.x, baseY: mk.y, moved: false };
          repaintLive();
          return;
        }

        // Placing a new Ladder tick
        if (ui.tool === 'ruler' && pt.y >= gy && pt.y <= gy + gh) {
          const label = (ui.customTick.trim() || ui.activeTick || '').slice(0, 16);
          if (!label) return;
          photo.rulerTicks = Array.isArray(photo.rulerTicks) ? photo.rulerTicks : [];
          if (photo.rulerTicks.length >= 16) return helpers.notify('手动刻度最多 16 个。', true);
          const ny = clamp((pt.y - gy) / gh, 0.01, 0.99);
          // If same label already placed, move it instead of duplicating
          const existing = photo.rulerTicks.find(t => t.label === label);
          if (existing) {
            existing.y = Math.round(ny * 10000) / 10000;
          } else {
            photo.rulerTicks.push({
              id: `tk_${Date.now().toString(36).slice(-4)}${photo.rulerTicks.length}`,
              label,
              y: Math.round(ny * 10000) / 10000,
            });
          }
          ui.customTick = '';
          advanceNextTick(ui, photo, ladderKey);
          helpers.markDirty();
          helpers.redraw();
          return;
        }

        // Placing a new on-gel local mark
        if (ui.tool === 'mark' && pt.x >= gx && pt.x <= gx + gw && pt.y >= gy && pt.y <= gy + gh) {
          photo.marks = Array.isArray(photo.marks) ? photo.marks : [];
          if (photo.marks.length >= 24) return helpers.notify('胶面标记最多 24 个。', true);
          const nx = Math.round(clamp((pt.x - gx) / gw, 0.01, 0.99) * 10000) / 10000;
          const ny = Math.round(clamp((pt.y - gy) / gh, 0.01, 0.99) * 10000) / 10000;
          const newMark = {
            id: `mk_${Date.now().toString(36).slice(-4)}${photo.marks.length}`,
            kind: ui.markKind,
            x: nx,
            y: ny,
            label: ui.markLabel.trim().slice(0, 32),
            color: ui.markColor,
          };
          if (ui.markKind === 'cutbox') {
            newMark.w = Math.round(clamp(0.85 / Math.max(1, lanes.length), 0.04, 0.25) * 10000) / 10000;
            newMark.h = 0.07;
          }
          photo.marks.push(newMark);
          ui.selectedMarkId = newMark.id;
          helpers.markDirty();
          helpers.redraw();
        }
      });

      realCanvas.addEventListener('pointermove', ev => {
        if (!lastGeom) return;
        const pt = toLocal(ev);
        if (!drag) {
          if (ui.tool === 'ruler' || ui.tool === 'mark') realCanvas.style.cursor = 'crosshair';
          else realCanvas.style.cursor = 'default';
          return;
        }
        if (drag.id !== ev.pointerId) return;
        const { gx, gy, gw, gh } = lastGeom;
        if (drag.kind === 'tick') {
          const tk = (photo.rulerTicks || []).find(t => t.id === drag.targetId);
          if (tk) {
            tk.y = Math.round(clamp((pt.y - gy) / gh, 0.01, 0.99) * 10000) / 10000;
            helpers.markDirty();
            repaintLive();
          }
        } else if (drag.kind === 'mark') {
          const mk = (photo.marks || []).find(m => m.id === drag.targetId);
          if (mk) {
            drag.moved = true;
            mk.x = Math.round(clamp(drag.baseX + (pt.x - drag.start.x) / gw, 0.01, 0.99) * 10000) / 10000;
            mk.y = Math.round(clamp(drag.baseY + (pt.y - drag.start.y) / gh, 0.01, 0.99) * 10000) / 10000;
            helpers.markDirty();
            repaintLive();
          }
        }
      });

      const stopDrag = ev => {
        if (!drag || drag.id !== ev.pointerId) return;
        if (realCanvas.hasPointerCapture(drag.id)) realCanvas.releasePointerCapture(drag.id);
        const wasSelectClick = drag.kind === 'mark' && !drag.moved && ui.tool === 'mark';
        drag = null;
        if (wasSelectClick) helpers.redraw();
      };
      realCanvas.addEventListener('pointerup', stopDrag);
      realCanvas.addEventListener('pointercancel', stopDrag);
    }

    // Fetch & render image
    fetchAttachmentImage(photo.attachment, photo.mime, helpers.authHeaders)
      .then(entry => {
        loadedEntry = entry;
        if (host.isConnected) repaintLive(false);
      })
      .catch(err => {
        if (host.isConnected) helpers.notify(err.message || '加载实拍胶图失败。', true);
      });
  }
}
