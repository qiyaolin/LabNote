// Per-batch date matrix. Observation rows belong to their recorded vessel, not a new passage.
const cultureLog = (() => {
  const nodeOf = r => r.kind === 'observation' ? rec.get(r.culture_id) : r;
  const roots = new Map(), owner = new Map();
  const dates = new Map(ofKind('daily').map(d => [d.date, d.id]));
  const activities = records.filter(r => r.kind === 'culture' || r.kind === 'observation');
  const laterFirst = (a,b) => b.date.localeCompare(a.date);
  const events = {
    start:       ['Start',    'aqua',   'M3 12h18M12 3v18'],
    thaw:        ['Thaw',     'aqua',   'M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12ZM9 14a3 3 0 0 0 3 3'],
    passage:     ['Passage',  'lilac',  'M4 8h16m-4-4 4 4-4 4M20 16H4m4 4-4-4 4-4'],
    split:       ['Split',    'lilac',  'M12 21v-4c0-6 7-4 7-10V3m-4 4 4-4 4 4M12 17c0-6-7-4-7-10V3m-4 4 4-4 4 4'],
    freeze:      ['Freeze',   'ice',    'M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l3-1-1-3m12 12-1-3 3-1M4 14l3 1-1 3M18 6l-1 3 3 1'],
    transfer:    ['Transfer', 'honey',  'M12 4h8v8m0-8L9 15m10 0v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4'],
    end:         ['End',      'slate',  'M4 4h16v16H4ZM8 12h8'],
    observation: ['Observe',  'ocean',  'M2 12C7 2 17 2 22 12 17 22 7 22 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0']
  };
  const kindOf = r => r.event || 'observation';
  const eventIcon = r => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${events[kindOf(r)][2]}"/></svg>`;
  const titleOf = r => events[kindOf(r)][0];
  const noteUrl = day => dates.has(day) ? idLink(dates.get(day)) : '#calendar/' + day;

  function rootOf(node) {
    const path = [];
    while (node.parent_id && !owner.has(node.id)) {
      path.push(node.id);
      node = rec.get(node.parent_id);
    }
    const root = owner.get(node.id) || node;
    for (const id of path) owner.set(id, root);
    return root;
  }

  // Batch labels can be reused. Only explicit parent references join rows.
  for (const r of activities) {
    const root = rootOf(nodeOf(r));
    if (!roots.has(root.id)) roots.set(root.id, {root, items:[], byDate:new Map()});
    const batch = roots.get(root.id);
    batch.items.push(r);
    if (!batch.byDate.has(r.date)) batch.byDate.set(r.date, []);
    batch.byDate.get(r.date).push(r);
  }
  const batches = [...roots.values()];
  function branches(batch, day) {
    const nodes = batch.items.filter(r=>r.kind==='culture' && r.date<=day);
    const parents = new Set(nodes.map(r=>r.parent_id));
    return nodes.filter(r=>!parents.has(r.id));
  }
  const isActive = c => !['end','transfer','freeze'].includes(c.event);
  function stateOf(nodes) {
    if (!nodes.length) return 'Upcoming';
    if (nodes.some(isActive)) return 'Active';
    if (nodes.some(c=>c.event==='freeze')) return 'Frozen';
    return 'Closed';
  }
  const filters = ['All','Active','Frozen','Closed','Upcoming'];
  for (const batch of batches) {
    const tips = branches(batch,today);
    batch.status = stateOf(tips);
    batch.hasFrozen = tips.some(n=>n.event==='freeze');
    batch.matches = label => batch.status===label || (label==='Frozen' && batch.hasFrozen);
    batch.names = batch.items.map(r=>[r.cell_line,r.batch,r.id,r.title,r.vessel,r.passage,r.location,r.run_id].join(' ')).join(' ').toLowerCase();
  }
  batches.sort((a,b)=>filters.indexOf(a.status)-filters.indexOf(b.status) ||
    laterFirst(a.items[0],b.items[0]) || a.root.batch.localeCompare(b.root.batch));
  const narrow = matchMedia('(max-width:650px)');
  const medium = matchMedia('(max-width:1080px)');
  const span = () => narrow.matches ? 3 : medium.matches ? 5 : 7;
  const defaultDay = activities.find(r=>r.date<=today)?.date || today;
  const recent = () => defaultDay < shift(today,1-span()) ? defaultDay : today;
  let end = recent(), filter = 'All', query = '', chosen = '', dayView = '';
  const findRows = () => batches.filter(b=>(filter==='All'||b.matches(filter)) &&
    query.trim().toLowerCase().split(/\s+/).every(term=>b.names.includes(term)));
  const colorsByLine = new Map();
  for(const b of batches) {
    if(!colorsByLine.has(b.root.cell_line)) colorsByLine.set(b.root.cell_line,colorsByLine.size);
  }
  function dish(batch) {
    // Stylized culture dish marks are identifiers, not measurements.
    const colors=['#0b8a83','#596ac6','#ba6c36','#a34c87','#4289b8','#547e48'];
    const n=colorsByLine.get(batch.root.cell_line);
    const cells=[[12,14,4],[25,13,2.7],[19,23,4.8],[29,26,2.2],[10,25,1.6],[19,9,1.5],[27,19,1.2]];
    return `<svg class="dish" aria-hidden="true" viewBox="0 0 40 40" style="color:${colors[n%colors.length]}">
      <circle cx="20" cy="20" r="18.6" fill="currentColor" opacity=".08"/>
      <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".72"/>
      <g transform="rotate(${n*69} 20 20)" fill="currentColor">
      ${cells.map(([x,y,r])=>`<circle cx="${x}" cy="${y}" r="${r}" opacity=".3"/><circle cx="${x+.35}" cy="${y-.25}" r="${r*.54}"/>`).join('')}</g></svg>`;
  }
  function badge(label) {
    return `<span class="cc-status cc-${label.toLowerCase()}">${label}</span>`;
  }
  function pick(r) {
    chosen=r.id; dayView='';
    if(r.date>end || r.date<shift(end,1-span())) end=r.date;
  }
  function dateLabel(start,last) {
    const month = d=>fmt(d,{month:'short',day:'numeric'});
    const a=start.slice(0,4)!==last.slice(0,4)?fmt(start):month(start);
    const b=start.slice(0,7)===last.slice(0,7)?Number(last.slice(-2))+', '+last.slice(0,4):fmt(last);
    return a+' – '+b;
  }
  const inRange = r=>r.date<=end && r.date>=shift(end,1-span());
  const cellKey = (root,day)=>root.id+'@'+day;
  function matrixCell(b,day) {
    const items=b.byDate.get(day)||[];
    const selected=items.some(r=>r.id===chosen);
    const klass=day===today?' cc-today':'';
    if (!items.length) return `<td class="cc-idle${klass}" aria-label="No record">·</td>`;
    const r = items.find(x=>x.id===chosen) || items.find(x=>x.event) || items[0];
    const [action,tone]=events[kindOf(r)];
    const oneKind = items.every(s=>kindOf(s)===kindOf(r));
    const count = items.length>1 ? (oneKind?'×'+items.length:'+'+(items.length-1)) : '';
    const info=items.map(x=>[titleOf(x),x.title,x.confluency].filter(Boolean).join(' · ')).join('\n');
    const label = [b.root.cell_line,b.root.batch,fullDay(day),info].join(' · ');
    const pct = kindOf(r)==='observation' && items.length===1 && /^\d{1,3}(?:\.\d+)?\s*%$/.test(r.confluency||'') ? r.confluency : '';
    return `<td class="${klass}"><button class="cc-event cc-${tone}" data-select="${r.id}"
      data-key="${cellKey(b.root,day)}" aria-label="${h(label)}" aria-pressed="${selected}" title="${h(info)}">
      ${eventIcon(r)}<span>${h(pct || action)}</span>${count?`<small>${count}</small>`:''}</button></td>`;
  }
  function matrix(rows,active) {
    const days=Array.from({length:span()},(_,i)=>shift(end,1-span()+i));
    const headers = days.map(d=>`<th scope="col" class="${d===today?'cc-today':''}">
      <button data-day="${d}" title="View matching updates for ${fullDay(d)}" aria-pressed="${dayView===d}">
      ${fmt(d,{weekday:'short'})}<b>${Number(d.slice(-2))}</b></button></th>`).join('');
    const body=rows.map(b=>{
      const c=b.root, selected=b===active;
      const item=b.items.find(inRange)||b.items[0];
      return `<tr class="${selected?'cc-selected':''}">
        <th scope="row"><button data-select="${item.id}" data-key="row-${c.id}" title="${h(c.cell_line+' · '+c.id)}">
        ${dish(b)}<span class="cc-identity"><b>${h(c.cell_line)}</b><span><span class="mono">${h(c.batch)}</span>${badge(b.status)}${b.status==='Active'&&b.hasFrozen?badge('Frozen'):''}</span></span></button></th>
        ${days.map(d=>matrixCell(b,d)).join('')}</tr>`;
    }).join('');
    return `<div class="cc-grid"><table aria-label="Cell culture activity by batch and date">
      <thead><tr><th scope="col">Cell line <span>/ Batch</span></th>${headers}</tr></thead>
      <tbody>${body}</tbody></table></div>`;
  }
  function filtersBar() {
    return filters.map(f=>{
      const n= f==='All'?batches.length:batches.filter(b=>b.matches(f)).length;
      return n || f===filter ? `<button data-filter="${f}" aria-pressed="${filter===f}">${f} <small>${n}</small></button>` : '';
    }).join('');
  }
  function controls() {
    return `<div class="cc-date-controls"><button class="btn" data-today>Today</button>
      <div class="cc-range"><button data-step="-1" aria-label="Previous dates">${icon('back')}</button>
      <label>${icon('calendar')}<span id="cc-range-label"></span><input type="date" id="cc-date" aria-label="Show dates ending on" min="0001-01-07" max="9999-12-31"></label>
      <button data-step="1" aria-label="Next dates">${icon('arrow')}</button></div></div>`;
  }

  function sourcePath(c) {
    const chain = [];
    for(let node=c;node;node=rec.get(node.parent_id)) chain.push(node);
    const labels=chain.reverse().map(x=>`<button data-select="${x.id}" title="${h(x.title)} · ${fmt(x.date)}">${h(x.vessel||x.id)}<small>${titleOf(x)}</small></button>`);
    return `<details class="cc-path"><summary>${icon('cloning')}Trace origin · ${chain.length} event${chain.length===1?'':'s'}</summary>
      <div>${labels.join(icon('arrow'))}</div></details>`;
  }
  function itemDetail(r,showBatch) {
    const c=nodeOf(r);
    const [label,tone]=events[kindOf(r)];
    const kv=(k,v)=>v?`<dt>${k}</dt><dd>${h(v)}</dd>`:'';
    const identity=[c.cell_line,c.batch].join(' · ');
    const info=[showBatch?label:null,c.passage,c.vessel,c.location].filter(Boolean);
    const destinations = new Set([r.run_id,...(r.links||[]).filter(id=>rec.get(id)?.kind==='run')].filter(Boolean));
    for(const run of runs) {
      if(data.refs[run.id].includes(r.id)) destinations.add(run.id);
    }
    const dest=[...destinations].map(id=>`<a class="cc-run" href="${idLink(id)}">${icon('open')}${h(rec.get(id).assay)} · ${id}</a>`);
    const fileCount=(r.attachments||[]).length;
    return `<article class="cc-entry" data-entry="${r.id}">
      <div class="cc-entry-title"><span class="cc-glyph cc-${tone}">${eventIcon(r)}</span>
        <div class="grow"><h3><a href="${idLink(r.id)}">${h(r.title)}</a></h3>
          <small>${h([showBatch?identity:label,...info].join('  ·  '))}</small></div>
        <a class="cc-go" href="${idLink(r.id)}" aria-label="Open record ${r.id}">${r.id}${icon('open')}</a></div>
      <dl>${kv('Confluency',r.confluency)}${kv('Morphology',r.morphology)}${kv('Activity',r.action)}${kv('Notes',r.notes)}${kv('Next action',r.next_action)}</dl>
      <div class="cc-links">${dest.join('')}${fileCount?`<a class="cc-run" href="${idLink(r.id)}">${icon('file')}${fileCount} file${fileCount===1?'':'s'}</a>`:''}
        ${showBatch?`<button class="cc-run" data-select="${r.id}">Batch history ${icon('arrow')}</button>`:''}</div>
      ${sourcePath(c)}</article>`;
  }
  // Keep the standalone experiment and date pages connected without copying measurements.
  function logTable(items,showDate=false) {
    const logs=items.filter(x=>x.kind==='culture'||x.kind==='observation');
    if(!logs.length) return '';
    const rows=logs.map(r=>{
      const c=nodeOf(r);
      const [label,tone]=events[kindOf(r)];
      const who=`<a href="#culture/${r.id}">${h(c.cell_line)} · ${h(c.batch)}</a>`;
      const branch=h([c.passage,c.vessel].filter(Boolean).join(' · ')||'—');
      const event=`<a class="cc-tag cc-${tone}" href="${idLink(r.id)}">${eventIcon(r)} ${label}</a>`;
      const route=r.run_id?`<br>${link(r.run_id)}`:'';
      const summary=h([r.confluency,r.morphology].filter(Boolean).join(' · ')||'—');
      const note=h(r.action||r.title)+(r.next_action?`<br><b>Next</b> ${h(r.next_action)}`:'');
      return [showDate?`<a href="#culture/${r.id}">${fmt(r.date)}</a>`:who,branch,event+route,summary,note];
    });
    return panel(showDate?'Batch log':'Cell culture',table(
      [showDate?'Date':'Cell line / Batch','Passage / vessel','Entry','Confluency & morphology','Activity & next'],rows));
  }
  function branchesAt(b,day) {
    const tips=branches(b,day);
    return `<details class="cc-branches"><summary>Branches on ${fmt(day)} <span>${tips.length}</span></summary>
      ${tips.map(c=>`<div>
        <button data-select="${c.id}" title="${h(c.title)}">${h(c.vessel||c.id)} <small>${h(c.passage)}</small></button>
        ${c.run_id?link(c.run_id):badge(stateOf([c]))}</div>`).join('')}</details>`;
  }

  function historyList(b) {
    return `<aside class="card cc-history"><div class="panel-top"><h2>Batch history</h2>
      <a href="${idLink(b.root.id)}">Open batch ${icon('open')}</a></div>
      <div class="cc-history-list">${b.items.map(r=>{
        const n=nodeOf(r);
        const [label,tone]=events[kindOf(r)];
        return `<button data-select="${r.id}" data-key="history-${r.id}" aria-pressed="${r.id===chosen}">
          <time datetime="${r.date}">${fmt(r.date,r.date.slice(0,4)===end.slice(0,4)?{month:'short',day:'numeric'}:undefined)}</time>
          <span class="cc-pin cc-${tone}"></span>
          <span class="grow"><b>${label}</b> <small>${h([n.vessel,n.passage,r.confluency].filter(Boolean).join(' · '))}</small></span>
          ${icon('arrow')}</button>`;
      }).join('')}</div>${branchesAt(b,rec.get(chosen).date)}</aside>`;
  }
  function context(rows,b) {
    if(!b && !dayView) {
      const last=rows.flatMap(b=>b.items).sort(laterFirst)[0];
      return `<div class="card cc-no-dates">No updates in this window.
        ${last?`<button data-select="${last.id}">Show latest record · ${fmt(last.date)}</button>`:''}</div>`;
    }
    const date=dayView||rec.get(chosen).date;
    const items=dayView?rows.flatMap(x=>x.byDate.get(date)||[]):b.byDate.get(date);
    const name=dayView?((filter!=='All'||query.trim())?'Day log · Filtered':'Day log'):b.root.cell_line+' · '+b.root.batch;
    const sorted=[...items].sort((a,b)=>Number(b.id===chosen)-Number(a.id===chosen));
    const contents=sorted.map(x=>itemDetail(x,!!dayView)).join('') ||
      empty('note','No updates on this date','Select a different day or change the filters.');
    return `<div class="cc-board${dayView?' cc-daily':''}"><section class="card">
      <div class="panel-top"><div class="cc-entry-head"><h2>${h(name)}</h2><span>${fullDay(date)}</span></div>
      <a class="cc-note-link" href="${noteUrl(date)}">${icon(dates.has(date)?'note':'calendar')}${dates.has(date)?'Daily note':'Calendar'}</a></div>
      ${contents}</section>${b?historyList(b):''}</div>`;
  }
  function paint() {
    if(!$('cc-table')) return;
    const rows=findRows();
    let current=rec.get(chosen);
    if(!dayView && (!current || !inRange(current) || !rows.includes(roots.get(rootOf(nodeOf(current)).id)))) {
      current=rows.map(b=>b.items.find(inRange)).find(Boolean);
      chosen=current?.id||'';
    }
    const active=dayView||!current?null:roots.get(rootOf(nodeOf(current)).id);
    $('cc-date').value=end;
    $('cc-range-label').textContent=dateLabel(shift(end,1-span()),end);
    $('cc-filters').innerHTML=filtersBar();
    const oldTop=document.querySelector('.cc-grid')?.scrollTop||0;
    $('cc-table').innerHTML=rows.length?matrix(rows,active):
      `<div class="cc-no-dates">No matching batches. <button data-clear>Clear filters</button></div>`;
    const grid=document.querySelector('.cc-grid');
    if(grid) grid.scrollTop=oldTop;
    $('cc-detail').innerHTML=rows.length?context(rows,active):'';
    const focus=document.querySelector('.cc-history-list [aria-pressed=true]');
    if(focus) focus.parentNode.scrollTop=focus.offsetTop-focus.parentNode.clientHeight/2+25;
  }
  function move(date,exactDay=false) {
    if(!/^\d{4}-\d\d-\d\d$/.test(date)||date<'0001-01-07') return;
    end=date;
    chosen='';
    dayView=exactDay?date:'';
  }
  function interact(e) {
    const btn=e.target.closest('button');
    if(!btn) return;
    const data=btn.dataset;
    const restoreKey=data.key;
    if(data.select) pick(rec.get(data.select));
    else if(data.filter) {filter=data.filter; chosen='';}
    else if(data.day) {dayView=data.day; chosen='';}
    else if('today' in data) move(today,true);
    else if('step' in data) move(shift(end,Number(data.step)*span()));
    else if('clear' in data) {
      query=''; filter='All'; $('cc-query').value='';
    } else return;
    paint();
    const focus=restoreKey?document.querySelector(`[data-key="${restoreKey}"]`):
      data.filter?document.querySelector(`[data-filter="${data.filter}"]`):
      data.day?document.querySelector(`[data-day="${data.day}"]`):null;
    focus?.focus({preventScroll:true});
    if(data.select||data.day) {
      const block=$('cc-detail');
      const top=block.getBoundingClientRect().top;
      if(top>innerHeight-260 || top<0) {
        const target=top<0?12:Math.max(20,innerHeight-330);
        window.scrollBy(0,top-target);
      }
    }
  }
  function mount() {
    if(!$('cc-browser')) return;
    $('cc-browser').addEventListener('click',interact);
    $('cc-query').value=query;
    $('cc-query').oninput=e=>{query=e.target.value;paint();};
    $('cc-date').onchange=e=>{move(e.target.value,true);paint();};
    paint();
    const grid=document.querySelector('.cc-grid'), selected=document.querySelector('.cc-selected');
    if(grid&&selected && selected.offsetTop>grid.clientHeight-50) grid.scrollTop=selected.offsetTop-grid.clientHeight/2;
  }
  function view(selected) {
    const r=rec.get(selected);
    if(r && (r.kind==='culture'||r.kind==='observation')) {query='';filter='All';pick(r);}
    if(!batches.length) return head('Cell Culture','Daily observations and batch histories')+
      panel('Culture log',empty('culture','No cultures recorded','Tell LabNote the cell line, batch label and date of your first entry.'));
    return `<div id="cc-browser">
      ${head('Cell Culture','Select a date for the day log or an event for its batch history.',controls())}
      <section class="card cc-matrix"><div class="cc-toolbar"><div id="cc-filters" role="group" aria-label="Current batch status" title="Status as of today. A batch can have both active and frozen branches."></div>
        <label class="cc-search">${icon('search')}<input type="search" id="cc-query" aria-label="Filter cell lines and batches" placeholder="Find a cell line or batch" autocomplete="off"></label></div>
        <div id="cc-table"></div>
        <footer><span>${icon('activity')}Percentages show recorded confluency.</span><span>· &nbsp; No entry</span><span>×N &nbsp; Same event type</span><span>+N &nbsp; More events</span></footer>
      </section><div id="cc-detail" aria-live="polite"></div></div>`;
  }
  for(const mq of [narrow,medium]) mq.addEventListener('change',()=>{
    if(!$('cc-browser')) return;
    const date=dayView||rec.get(chosen)?.date;
    if(date && date<shift(end,1-span())) end=date;
    paint();
  });
  function batchLog(r) {
    return roots.has(r.id)?logTable(roots.get(r.id).items,true):'';
  }
  return {view,mount,logTable,batchLog};
})();
