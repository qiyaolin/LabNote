// Fictional two-day design walkthrough. No connection to the notebook or to external services.
const Workspace = (() => {
  const readings = typeof module === 'object' ? require('../readings/model.js') : Readings;
  const ids = ['A', 'B', 'C'];
  // Previous tasks are aggregate counts from this example only, not a protocol.
  const prior = { A:[6, 9], B:[4, 8], C:[3, 10], D:[8, 12] };
  function createDay() {
    const rows = ids.map((id, i) => ({
      id, name:'Plasmid ' + id, c:['24.80', '31.20', ''][i], a:'', b:'',
      valueDay:id === 'C' ? null : 15, originalDay:15, day:15, revision:1,
      done:id === 'A', adopted:id === 'A' ? 1 : null
    }));
    return {rows, log:[], changes:[], review:false, received:null};
  }
  function part(d, id) {
    const r = d.rows.find(row => row.id === id);
    if (!r) throw new Error('找不到参与对象。');
    return r;
  }
  function statusFor(d, id) {
    const {originalDay, day, done, revision} = part(d, id);
    return {originalDay, day, done, revision};
  }
  const readValue = (d, id) => part(d, id).c;
  function recordValue(d, id, raw) {
    const row = part(d,id);
    const before = row.c;
    if (!readings.commit(d, id, 'c', raw)) return;
    // Clearing and re-entering the same observation must not change its source date.
    row.valueDay ??= row.day;
    const when = row.valueDay;
    d.changes.push({id, when, text:'浓度 '+(before || '空白')+' → '+(row.c || '空白')+' ng/µL'});
  }
  function setDone(d, id, done) {
    const row = part(d, id);
    if (row.done === done) return;
    row.done = done;
    row.adopted = done ? row.revision : null;
    d.changes.push({id, when:row.day, text:(done ? '确认完成' : '撤销完成确认') + ' · v'+row.revision});
  }
  function reschedule(d, id, day) {
    const row = part(d, id);
    if (row.day === day) return;
    if (row.done) throw new Error('已完成的工作保留原日期。');
    if (![15,16].includes(day)) throw new Error('示例只包含两天。');
    const old = row.day;
    row.day = day;
    row.revision++;
    d.changes.push({id, when:old, text:'改期 12/'+old+' → 12/'+day+' · v'+row.revision});
  }
  function endOfDay(d, day) {
    const scheduled = ids.filter(id=>part(d,id).day===day);
    return {
      scheduled, confirmed:scheduled.filter(id=>part(d,id).done),
      unconfirmed:scheduled.filter(id=>!part(d,id).done),
      earlier:ids.filter(id=>part(d,id).day<day && !part(d,id).done),
      entered:ids.filter(id=>part(d,id).valueDay===day && readValue(d,id))
    };
  }
  function advance(d,id,day) {
    const [completed,total] = prior[id];
    const row = id === 'D' ? null : part(d,id);
    return {completed:completed+(row?.done && row.day<=day ? 1 : 0), total};
  }
  function stage(d,id,day) {
    if (id === 'D') return d.received && d.received<=day ? '报告已到，待核对' : '等待外部报告';
    const r=part(d,id);
    if (r.day>day) return '测量已排至 12/'+r.day;
    if (r.done) return '本次测量已确认';
    if (r.day<day) return '原定 12/'+r.day+'，待确认';
    if (r.valueDay>day) return '待确认测量';
    if (r.c && r.valueDay!==day) return '12/'+r.valueDay+' 已录入，待确认';
    return r.c ? '已录入，待确认' : (id==='C' ? '浓度待重测' : '待确认测量');
  }
  function brief(d, day) {
    const lines = ['Daily note · December '+day+', 2026'];
    const {scheduled, confirmed, earlier} = endOfDay(d,day);
    const entries = d.rows.filter(r=>r.originalDay===day || r.day===day || (r.c && r.valueDay===day));
    if (entries.length) {
      lines.push('', 'CL-15 · NanoDrop measurements');
      if (scheduled.length) lines.push('Completion confirmed for '+confirmed.length+' of '+scheduled.length+' scheduled samples.');
    }
    for (const r of entries) {
      const text=[];
      if (r.day === day) {
        text.push(r.done ? 'Measurement confirmed (plan v'+r.adopted+').' : 'Completion unconfirmed.');
        if (r.originalDay!==day) text.push('Originally scheduled for Dec '+r.originalDay+'.');
      } else if (r.originalDay===day) text.push('Rescheduled to Dec '+r.day+'.');
      if (r.c && r.valueDay===day) text.push('Recorded concentration: '+r.c+' ng/µL.');
      if (r.c && r.day===day && r.valueDay<day) text.push('Reading from Dec '+r.valueDay+': '+r.c+' ng/µL.');
      lines.push(r.name+' — '+text.join(' '));
    }
    if (day===15) {
      lines.push('', 'Image review', 'IMG-03 · PL-02, well B03 — '+(d.review?'Review confirmed.':'Review unconfirmed.'));
    } else if (!scheduled.length) lines.push('','No work scheduled for this date.');
    lines.push('', 'Follow-up');
    if (earlier.length) lines.push('Dec 15 · Measurement completion unconfirmed for '+earlier.join(', ')+'.');
    if (day===16 && !d.review) lines.push('Dec 15 · Image review unconfirmed for IMG-03, PL-02, well B03.');
    lines.push('IMG-03 · PL-02, well B04 imaging — Outstanding from Dec 14. No new date set.');
    lines.push('Plasmid D — '+(d.received && d.received<=day ? 'Report received. Review pending.' : 'Awaiting sequencing results.'));
    return lines.join(String.fromCharCode(10));
  }
  return {createDay, readValue, recordValue, setDone, reschedule, statusFor, endOfDay, advance, stage, brief};
})();

if (typeof module === 'object') module.exports = Workspace;
