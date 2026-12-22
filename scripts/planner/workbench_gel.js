// Scientific SVG visualizations: SnapGene-inspired simulated agarose gel & Thermocycler temperature profile.
// Both explicitly display provenance and distinguish planned expectations/estimates from real measurements.
import {h} from './html.js';
import {fmtSec} from './workbench_engine.js';

export const LADDERS = {
  '1kb_plus': {
    name: 'NEB 1 kb Plus',
    bands: [10000, 8000, 6000, 5000, 4000, 3000, 2000, 1500, 1200, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100],
    bright: new Set([3000, 1000, 500]),
    labeled: new Set([10000, 6000, 3000, 2000, 1500, 1000, 500, 300, 200, 100]),
    quickTicks: ['10k', '6k', '3k', '2k', '1.5k', '1k', '0.5k', '0.3k', '0.1k'],
  },
  '100bp': {
    name: 'NEB 100 bp',
    bands: [1500, 1200, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100],
    bright: new Set([1000, 500]),
    labeled: new Set([1500, 1000, 700, 500, 300, 200, 100]),
    quickTicks: ['1.5k', '1k', '0.7k', '0.5k', '0.3k', '0.2k', '0.1k'],
  },
};

export function fmtBpShort(bp) {
  if (bp >= 1000) return `${(bp / 1000).toFixed(bp % 1000 === 0 ? 0 : 1)}k`;
  return String(bp);
}

export function renderSimulatedGel(lanes, ladderKey = '1kb_plus', gelPct = 1.0, opts = {}) {
  const ladder = LADDERS[ladderKey] || LADDERS['1kb_plus'];
  const hideHeader = !!opts.hideHeader;
  const compact = !!opts.compact;
  const minBp = 80;
  const maxBp = ladderKey === '100bp' ? 2000 : 14000;
  const logMin = Math.log10(minBp);
  const logMax = Math.log10(maxBp);

  const leftPad = opts.leftPad ?? 60;
  const rightPad = opts.rightPad ?? 12;
  const topPad = hideHeader ? 8 : 72;
  const bottomPad = hideHeader ? 24 : 34;
  const gelH = opts.gelH ?? (compact ? 186 : 246);
  const laneCount = Math.max(1, lanes.length);
  const trackW = opts.trackW ?? Math.max(420, laneCount * 76);
  const laneW = trackW / laneCount;
  const totalW = leftPad + trackW + rightPad;
  const totalH = topPad + gelH + bottomPad;

  const yForBp = bp => {
    const clamped = Math.max(minBp, Math.min(maxBp, Number(bp) || 100));
    const norm = (logMax - Math.log10(clamped)) / (logMax - logMin);
    const curve = Math.pow(norm, gelPct >= 1.5 ? 0.92 : 1.0);
    return topPad + 16 + curve * (gelH - 32);
  };

  let svg = `<svg class="sim-gel${hideHeader ? ' sim-gel-stacked' : ''}" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" role="img" aria-label="SnapGene 风格预期模拟胶图">
    <defs>
      <linearGradient id="gel-bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#131c22"/>
        <stop offset="100%" stop-color="#0b1014"/>
      </linearGradient>
      <filter id="dna-glow" x="-25%" y="-80%" width="150%" height="260%">
        <feGaussianBlur stdDeviation="2.1" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    <rect x="${leftPad}" y="${topPad}" width="${trackW}" height="${gelH}" rx="8" fill="url(#gel-bg)" stroke="#23333d"/>`;

  lanes.forEach((lane, idx) => {
    const x = leftPad + idx * laneW;
    const cx = x + laneW / 2;
    const bw = Math.max(14, Math.min(54, laneW - 18));
    const wellY = topPad + 7;
    const isEmpty = lane.kind === 'empty';
    const shortName = isEmpty ? '' : (lane.label.length > 10 ? lane.label.slice(0, 9) + '…' : lane.label);
    const prev = idx > 0 ? lanes[idx - 1] : null;
    const laneKey = ln => ln.kind === 'empty' ? `empty:${ln.id}` : ln.kind === 'ladder' ? 'ladder' : (ln.constructId || ln.itemId || ln.label);
    const newGroup = idx > 0 && laneKey(lane) !== laneKey(prev);

    if (idx > 0) {
      svg += `<line x1="${x.toFixed(1)}" y1="${topPad + 2}" x2="${x.toFixed(1)}" y2="${topPad + gelH - 2}" stroke="${newGroup ? '#334d5c' : '#1b2831'}" stroke-width="${newGroup ? 1.4 : 0.9}" ${newGroup ? '' : 'stroke-dasharray="2 3"'}/>`;
    }
    if (lane.groupAccent && !isEmpty) {
      svg += `<rect x="${(x + 1).toFixed(1)}" y="${topPad}" width="${Math.max(2, laneW - 2).toFixed(1)}" height="3" fill="${lane.groupAccent}" opacity="0.88"/>`;
    }
    if (lane.excised || lane.screenOk) {
      svg += `<rect x="${(x + 3).toFixed(1)}" y="${topPad + 2}" width="${(laneW - 6).toFixed(1)}" height="${gelH - 4}" rx="5" fill="#10b981" fill-opacity="0.11" stroke="#34d399" stroke-width="1" stroke-dasharray="3 2"/>`;
    } else if (lane.sentSeq) {
      svg += `<rect x="${(x + 3).toFixed(1)}" y="${topPad + 2}" width="${(laneW - 6).toFixed(1)}" height="${gelH - 4}" rx="5" fill="#38bdf8" fill-opacity="0.10" stroke="#38bdf8" stroke-width="1" stroke-dasharray="3 2"/>`;
    } else if (isEmpty) {
      svg += `<rect x="${(x + 3).toFixed(1)}" y="${topPad + 2}" width="${(laneW - 6).toFixed(1)}" height="${gelH - 4}" rx="4" fill="#ffffff" fill-opacity="0.02"/>`;
    }

    if (!hideHeader) {
      svg += `<text x="${cx.toFixed(1)}" y="16" text-anchor="middle" class="gel-lnum">${isEmpty ? '空孔' : `L${idx + 1}${lane.excised ? ' ✂' : ''}${lane.screenOk ? ' ✓' : ''}${lane.sentSeq ? ' ○' : ''}`}</text>
        ${shortName ? `<text x="${cx.toFixed(1)}" y="33" text-anchor="middle" class="gel-lname">${h(shortName)}</text>` : ''}
        ${lane.sub ? `<text x="${cx.toFixed(1)}" y="50" text-anchor="middle" class="gel-lsub">${h(lane.sub)}</text>` : ''}`;
    }

    svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${wellY}" width="${bw.toFixed(1)}" height="5" rx="1.5" fill="${isEmpty ? '#1d2830' : '#2b3b46'}"/>`;

    if (lane.kind === 'ladder') {
      for (const bp of ladder.bands) {
        const y = yForBp(bp);
        const isBright = ladder.bright.has(bp);
        svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(y - (isBright ? 2.1 : 1.1)).toFixed(1)}" width="${bw.toFixed(1)}" height="${isBright ? 4.2 : 2.2}" rx="1.3" fill="${isBright ? '#e0f7ff' : '#7ba2b8'}" opacity="${isBright ? 0.96 : 0.72}" ${isBright ? 'filter="url(#dna-glow)"' : ''}><title>${h(ladder.name)} · ${bp} bp</title></rect>`;
        if (ladder.labeled.has(bp)) {
          svg += `<text x="${leftPad - 8}" y="${(y + 3.2).toFixed(1)}" text-anchor="end" class="gel-bp">${fmtBpShort(bp)}</text>`;
        }
      }
    } else if (!isEmpty) {
      for (const band of lane.bands) {
        const y = yForBp(band.bp);
        const color = band.primary
          ? (lane.kind === 'digest' ? '#5ef2b8' : '#6ed6ff')
          : '#8fa4b2';
        const opacity = band.primary ? 0.96 : 0.48;
        const height = band.primary ? 4.4 : 2.6;
        const tip = `${lane.label}${lane.sub ? ' (' + lane.sub + ')' : ''} · Expected ${band.bp} bp${band.primary ? '' : ' (excised stuffer)'}`;
        svg += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(y - height / 2).toFixed(1)}" width="${bw.toFixed(1)}" height="${height}" rx="2" fill="${color}" opacity="${opacity}" ${band.primary ? 'filter="url(#dna-glow)"' : ''}><title>${h(tip)}</title></rect>
          <text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" class="gel-band-label${band.primary ? '' : ' stuffer'}">${fmtBpShort(band.bp)}${band.primary ? '' : ' (cut)'}</text>`;
      }
    }
  });

  const legY = totalH - 8;
  svg += `<circle cx="${leftPad + 4}" cy="${legY - 3.5}" r="3.2" fill="#6ed6ff"/>
    <text x="${leftPad + 11}" y="${legY}" class="gel-foot">PCR</text>
    <circle cx="${leftPad + 42}" cy="${legY - 3.5}" r="3.2" fill="#5ef2b8"/>
    <text x="${leftPad + 49}" y="${legY}" class="gel-foot">载体/酶切</text>
    <circle cx="${leftPad + 112}" cy="${legY - 3.5}" r="3.2" fill="#8fa4b2"/>
    <text x="${leftPad + 119}" y="${legY}" class="gel-foot">副带</text>
    <text x="${leftPad + 150}" y="${legY}" class="gel-foot">· ${h(ladder.name)} · ${gelPct}% 胶 · 预期模拟（依据设计长度推算，非实拍结果）</text></svg>`;
  return svg;
}

export function renderThermocyclerProfile(blk) {
  const p = blk.preset;
  const minTa = blk.temps?.length ? Math.min(...blk.temps) : 55;
  const maxTa = blk.temps?.length ? Math.max(...blk.temps) : 55;
  const midTa = (minTa + maxTa) / 2;
  const hasStage2 = Number(p.stage2Cycles) > 0;
  const taText = minTa === maxTa ? `${minTa}°C` : `${minTa}–${maxTa}°C`;

  const steps = [
    { group: 'init', label: 'Init', temp: Number(p.initTemp), sec: Number(p.initSec) },
    { group: 's1', label: 'Denat', temp: Number(p.stage1DenatTemp), sec: Number(p.stage1DenatSec) },
    { group: 's1', label: 'Anneal', temp: midTa, minT: minTa, maxT: maxTa, sec: Number(p.stage1AnnealSec), gradient: minTa !== maxTa },
    { group: 's1', label: 'Extend', temp: Number(p.extTemp), sec: Number(blk.extSec) },
  ];
  if (hasStage2) {
    steps.push(
      { group: 's2', label: 'Denat', temp: Number(p.stage2DenatTemp), sec: Number(p.stage2DenatSec) },
      { group: 's2', label: 'Ext', temp: Number(p.extTemp), sec: Number(blk.extSec) },
    );
  }
  steps.push(
    { group: 'final', label: 'Final', temp: Number(p.extTemp), sec: Number(p.finalExtSec) },
    { group: 'hold', label: 'Hold', temp: Number(p.holdTemp), sec: null },
  );

  const leftPad = 46;
  const rightPad = 16;
  const topPad = 36;
  const plotH = 132;
  const bottomPad = 38;
  const segW = 66;
  const rampW = 18;
  const stepSpan = segW + rampW;
  const width = leftPad + steps.length * stepSpan + rightPad;
  const height = topPad + plotH + bottomPad;
  const baseY = topPad + plotH;

  const yForTemp = t => {
    const clamped = Math.max(0, Math.min(105, Number(t) || 0));
    return topPad + plotH - (clamped / 105) * plotH;
  };

  const uidGrad = `tc-area-${blk.id}`;
  let svg = `<svg class="tc-chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="PCR 热循环温度曲线可视化">
    <defs>
      <linearGradient id="${uidGrad}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#e05a3a" stop-opacity="0.22"/>
        <stop offset="35%" stop-color="#0d8a6a" stop-opacity="0.16"/>
        <stop offset="65%" stop-color="#e89a25" stop-opacity="0.14"/>
        <stop offset="100%" stop-color="#4e7994" stop-opacity="0.04"/>
      </linearGradient>
    </defs>`;

  for (const refT of [100, 72, 55, 4]) {
    const y = yForTemp(refT);
    svg += `<line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${width - rightPad}" y2="${y.toFixed(1)}" class="tc-grid"/>
      <text x="${leftPad - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="tc-axis">${refT}°C</text>`;
  }

  const groupBounds = name => {
    const indices = steps.map((s, i) => (s.group === name ? i : -1)).filter(i => i >= 0);
    if (!indices.length) return null;
    const x1 = leftPad + indices[0] * stepSpan - 5;
    const x2 = leftPad + indices.at(-1) * stepSpan + segW + 5;
    return { x1, x2, cx: (x1 + x2) / 2 };
  };
  const b1 = groupBounds('s1');
  if (b1) {
    svg += `<rect x="${b1.x1}" y="${topPad - 20}" width="${b1.x2 - b1.x1}" height="${plotH + 26}" rx="9" class="tc-box-s1"/>
      <text x="${b1.cx}" y="${topPad - 6}" text-anchor="middle" class="tc-box-lbl s1">Stage 1 · ×${p.stage1Cycles} cycles</text>`;
  }
  const b2 = groupBounds('s2');
  if (b2) {
    svg += `<rect x="${b2.x1}" y="${topPad - 20}" width="${b2.x2 - b2.x1}" height="${plotH + 26}" rx="9" class="tc-box-s2"/>
      <text x="${b2.cx}" y="${topPad - 6}" text-anchor="middle" class="tc-box-lbl s2">Stage 2 · ×${p.stage2Cycles} cycles</text>`;
  }

  const pts = [];
  steps.forEach((st, i) => {
    const x1 = leftPad + i * stepSpan;
    const x2 = x1 + segW;
    const y = yForTemp(st.temp);
    pts.push(`${x1.toFixed(1)},${y.toFixed(1)}`, `${x2.toFixed(1)},${y.toFixed(1)}`);
  });
  const firstX = leftPad;
  const lastX = leftPad + (steps.length - 1) * stepSpan + segW;
  svg += `<polygon points="${firstX},${baseY} ${pts.join(' ')} ${lastX},${baseY}" fill="url(#${uidGrad})"/>
    <polyline points="${pts.join(' ')}" class="tc-line"/>`;

  steps.forEach((st, i) => {
    const x1 = leftPad + i * stepSpan;
    const x2 = x1 + segW;
    const cx = (x1 + x2) / 2;
    const y = yForTemp(st.temp);
    if (st.gradient) {
      const yTop = yForTemp(st.maxT);
      const yBot = yForTemp(st.minT);
      svg += `<rect x="${x1}" y="${yTop.toFixed(1)}" width="${segW}" height="${Math.max(10, yBot - yTop).toFixed(1)}" rx="4" class="tc-grad-band"/>`;
    }
    const platColor = st.temp >= 90 ? '#c84b31' : st.temp >= 68 ? '#086953' : st.temp <= 12 ? '#4d748f' : '#c97a0a';
    svg += `<line x1="${x1}" y1="${y.toFixed(1)}" x2="${x2}" y2="${y.toFixed(1)}" stroke="${platColor}" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="${x1}" cy="${y.toFixed(1)}" r="2.6" fill="${platColor}"/>
      <circle cx="${x2}" cy="${y.toFixed(1)}" r="2.6" fill="${platColor}"/>`;
    const tempStr = st.gradient ? taText : `${st.temp}°C`;
    const timeStr = st.sec == null ? '∞' : fmtSec(st.sec);
    const labelY = st.temp > 82 ? y + 15 : y - 16;
    const timeY = st.temp > 82 ? y + 27 : y - 5;
    svg += `<text x="${cx}" y="${labelY.toFixed(1)}" text-anchor="middle" class="tc-pt-temp">${h(tempStr)}</text>
      <text x="${cx}" y="${timeY.toFixed(1)}" text-anchor="middle" class="tc-pt-time">${h(timeStr)}</text>
      <text x="${cx}" y="${topPad + plotH + 16}" text-anchor="middle" class="tc-step-name">${h(st.label)}</text>`;
  });

  const rt = blk.runtime;
  const foot = `恒温 ${rt.holdLabel} + 升降温爬坡估算 ${rt.rampLabel}（按 2.5°C/s）`;
  svg += `<text x="${leftPad}" y="${height - 6}" class="tc-foot">${h(foot)}</text></svg>`;
  return svg;
}
