// Identity comes from archive links. Display labels are deliberately non-unique.
function positionLink(run, position, label) {
  return '<a href="' + h(idLink(run) + '/' + encodeURIComponent(position)) + '">' + h(label) + '</a>';
}

const archive = (() => {
  const byDate = new Map();
  const registered = new Map(), mentions = new Map(), evidence = new Map();
  const keyLink = (owner, field, key) => idLink(owner.id)+'/'+field+'/'+encodeURIComponent(key);
  const chip = (url, label, color='teal') =>
    `<a class="badge mono ${color}" href="${h(url)}">${h(label)}</a>`;
  const count = (n, label) => `${n} ${label}${n===1?'':'s'}`;
  function append(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  for (const master of constructs) {
    for (const attempt of master.attempts || []) {
      if (attempt.id) append(byDate,attempt.date,{master,attempt});
    }
    for (const item of master.candidates || []) {
      if (item.benchling_id) registered.set(item.benchling_id, {master, item});
      if (item.run_id && item.position) append(evidence, item.run_id, {master,item});
    }
  }
  for (const run of runs) {
    for (const sample of run.samples || []) {
      if (sample.benchling_id) append(mentions, sample.benchling_id, {run,sample});
    }
  }
  function datedEntries(date) {
    const items = byDate.get(date) || [];
    if (!items.length) return '';
    return panel('Construct history',items.map(({master,attempt})=>
      `<a class="record" href="${h(keyLink(master,'attempt',attempt.id))}">${symbol('cloning','violet')}
        <span class="grow"><b>${h(master.title)} · ${h(attempt.label)}</b>
          <small class="mono">${h([master.id,attempt.id,attempt.design_id].filter(Boolean).join(' · '))}</small></span>
        ${tag(attempt.status)}${icon('arrow')}</a>`).join(''));
  }
  function registeredLink(id) {
    const hit = registered.get(id);
    return hit ? chip(keyLink(hit.master,'candidate',hit.item.id),id) : '—';
  }
  function evidenceLinks(run) {
    const links = new Map();
    for (const {master,item} of evidence.get(run.id) || []) {
      append(links, item.position, chip(keyLink(master,'candidate',item.id),master.id+' / '+item.id,'violet'));
    }
    return links;
  }
  function searchHit(id) {
    if (!registered.has(id)) return '';
    const {master,item} = registered.get(id);
    const labels = [master.id, item.attempt_id, item.id, count(mentions.get(id)?.length||0,'reference')];
    return `<p>Exact Benchling ID</p><a class="record" href="${h(keyLink(master,'candidate',item.id))}">${symbol('link','teal')}
      <span class="grow"><b>${h(id)} · ${h(master.title)}</b><small>${h(labels.filter(Boolean).join(' · '))}</small></span>${icon('arrow')}</a>`;
  }

  // Show the relevant part of a shared record from either side of a link.
  function shortcuts(origin, other) {
    const master = origin.kind==='construct' ? origin : other.kind==='construct' ? other : null;
    if (!master) return '';
    const source = origin===master ? other : origin;
    if (origin===master) {
      const positions = (source.samples||[]).filter(s=>s.construct_id===master.id);
      return positions.map(s=>positionLink(source.id,s.position,
        s.position+' · '+(s.benchling_id || s.sample))).join('');
    }
    const attempts = (master.attempts||[]).filter(a=>a.id && (a.design_id===source.id || a.run_id===source.id));
    const candidates = (master.candidates||[]).filter(c=>c.run_id===source.id);
    return attempts.map(a=>chip(keyLink(master,'attempt',a.id),a.id)).join('')+
      candidates.map(c=>chip(keyLink(master,'candidate',c.id),c.position?c.position+' · '+c.id:c.id,'violet')).join('');
  }
  function connections(r) {
    const outgoing = new Set(data.refs[r.id]);
    const groups = new Map([['References',[]],['Referenced by',[]],['Mutual references',[]]]);
    for (const other of records) {
      if (other===r) continue;
      const to = outgoing.has(other.id), from = data.refs[other.id].includes(r.id);
      if (to||from) groups.get(to&&from?'Mutual references':to?'References':'Referenced by').push(other);
    }
    let total = 0, html = '';
    for (const [title,items] of groups) {
      if (!items.length) continue;
      total += items.length;
      html+=`<section class="arc-links"><h3>${title} <span>${items.length}</span></h3>`+
        items.map(other=>{
          const targets = shortcuts(r,other);
          return `<div><a class="arc-link" href="${idLink(other.id)}"><span class="grow">${h(other.title)}
            <small><span class="mono">${h(other.id)}</span> · ${fmt(other.date)}</small></span>${icon('arrow')}</a>
            ${targets?'<div class="arc-targets">'+targets+'</div>':''}</div>`;
        }).join('')+'</section>';
    }
    return total ? panel('Record connections',html,`<span class="badge gray">${total}</span>`) : '';
  }
  function evidenceLink(item) {
    if (!item.run_id) return '';
    return item.position ? positionLink(item.run_id,item.position,item.run_id+' / '+item.position) : link(item.run_id);
  }
  function candidate(item) {
    const values = [
      ['Sequence',item.sequence_status], ['Conclusion',item.conclusion], ['Storage',item.storage]
    ].filter(([,text])=>text);
    const evidence = evidenceLink(item);
    const label = item.label ? `<span>Label <b>${h(item.label)}</b></span>` : '';
    return `<div class="arc-item" data-candidate="${h(item.id)}">
      <div class="flex"><b class="mono">${h(item.id)}</b>${label}${tag(item.status)}
        ${item.benchling_id?'<span class="badge teal mono">'+h(item.benchling_id)+'</span>':''}</div>
      <dl>${evidence?'<dt>Evidence</dt><dd>'+evidence+'</dd>':''}
        ${values.map(([name,text])=>`<dt>${name}</dt><dd class="ln-text">${h(text)}</dd>`).join('')}</dl>
    </div>`;
  }
  function history(master) {
    const attempts = [...(master.attempts||[])].sort((a,b)=>a.date.localeCompare(b.date));
    const items = group(master.candidates||[],'attempt_id');
    const timeline = attempts.map(a=>{
      const children = a.id ? items.get(a.id)||[] : [];
      const design = a.design_id ? 'Design '+link(a.design_id) : '';
      const source = a.run_id ? 'Record '+link(a.run_id) : '';
      const parts = [design,source].filter(Boolean).join(' &nbsp;·&nbsp; ');
      return `<li${a.id?' data-attempt="'+h(a.id)+'"':''}><div class="arc-event">
        <div class="flex flex-tight small muted">${a.id?'<b class="mono">'+h(a.id)+'</b> · ':''}<a href="#calendar/${a.date}"><time>${fmt(a.date)}</time></a></div>
        <div class="flex"><h3>${h(a.label)}</h3>${tag(a.status)}</div>
        ${parts?'<div class="arc-meta">'+parts+'</div>':''}${children.map(candidate).join('')}</div></li>`;
    }).join('');
    const unlinked = items.get(undefined) || [];
    const title = count(attempts.length,'attempt')+' · '+count(master.candidates?.length||0,'candidate');
    return panel('Design history',timeline?`<ol class="arc-timeline">${timeline}</ol>`:
      '<p class="pad muted">No attempts recorded.</p>',`<small class="muted">${title}</small>`)+
      (unlinked.length ? panel('Candidates without an attempt link','<div class="arc-unlinked">'+unlinked.map(candidate).join('')+'</div>') : '');
  }
  function register(master) {
    const items = (master.candidates||[]).filter(i=>i.benchling_id);
    if (!items.length) return '';
    return panel('Benchling IDs', items.map(item=>{
      const uses=mentions.get(item.benchling_id)||[];
      const details = [item.attempt_id,item.id].filter(Boolean).join(' / ');
      return `<div class="arc-registered"><div class="flex">${registeredLink(item.benchling_id)}<span class="mono muted">${h(details)}</span></div>
        <p class="small muted">${uses.length ? count(uses.length,'explicit reference') : 'No sample references recorded'}</p>${uses.map(({run,sample})=>
          `<div>${positionLink(run.id,sample.position,run.id+' / '+sample.position)} · ${h(sample.sample)}</div>`).join('')}</div>`;
    }).join(''));
  }
  function overview() {
    const cards=constructs.map(c=>{
      const ids=(c.candidates||[]).filter(i=>i.benchling_id).map(i=>registeredLink(i.benchling_id));
      const attempts=(c.attempts||[]).map(a=>a.id ?
        chip(keyLink(c,'attempt',a.id),[a.id,a.design_id].filter(Boolean).join(' · '),'blue') : '');
      const candidates=(c.candidates||[]).map(item=>
        `<div class="arc-summary"><a class="mono" href="${h(keyLink(c,'candidate',item.id))}">${h([item.attempt_id,item.id].filter(Boolean).join(' / '))}</a>
          ${tag(item.status)}<span class="mono">${evidenceLink(item)}</span></div>`).join('');
      const description = [c.project,c.target,count(attempts.length,'attempt')].filter(Boolean).join(' · ');
      return `<section class="card"><div class="subhead"><span class="mono muted">${h(c.id)}</span>
        <h2><a href="${idLink(c.id)}">${h(c.title)}</a></h2>${tag(c.status)}${button('History',idLink(c.id),'open')}</div>
        <div class="arc-overview"><div><p class="muted">${h(description)}</p>
          <div class="flex flex-tight">${attempts.join('')}${ids.join('')}</div></div>
          <div>${candidates||'<span class="muted">No candidates recorded.</span>'}</div></div></section>`;
    }).join('');
    return head('Cloning','Open a target to review its design history, candidates and linked records.')+
      `<div class="stack">${cards||panel('Constructs',empty('cloning','No constructs yet','Approved records will appear here.'))}</div>`;
  }
  return {overview, history, register, searchHit, datedEntries, entryCount:d=>byDate.get(d)?.length||0, connections, registeredLink, evidenceLinks};
})();
