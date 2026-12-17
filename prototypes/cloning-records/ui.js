const iconPaths={
  right:'M9 5l7 7-7 7',left:'M15 5l-7 7 7 7',arrow:'M5 12h14m-5-5 5 5-5 5',
  file:'M6 3H14L19 8V21H5V3H6M14 3V9H19M9 13H15M9 17H14',plus:'M12 5v14M5 12h14',ok:'M4 12l5 5L20 6',
  layers:'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
  link:'M10 14l4-4M8 10l-3 3a4.3 4.3 0 0 0 6 6l3-3M10 8l3-3a4.3 4.3 0 0 1 6 6l-3 3',
  expand:'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6',
  calendar:'M4 6h16v15H4ZM8 3v5M16 3v5M4 11h16',back:'M20 12H4m6-6-6 6 6 6',
  save:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',close:'M6 6l12 12M18 6 6 18'
};
function icon(k){return `<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${iconPaths[k]}"/></svg>`}
function btn(action,html,cls='',attrs=''){
  return `<button type="button" class="${cls} cursor-interaction" data-act="${e(action)}" ${attrs}>${html}</button>`
}
function field(key,label,value='',hint='',other=''){
  return `<label class="field"><span>${e(label)}</span><input lang="en" maxlength="280" data-field="${e(key)}" value="${e(value)}" placeholder="${e(hint)}" ${other}></label>`
}
function sel(key,label,opts,value=''){
  return `<label class="field"><span>${e(label)}</span><select data-field="${e(key)}">${join(opts.map(opt=>{const [v,t]=Array.isArray(opt)?opt:[opt,opt];return `<option value="${e(v)}" ${value===v?'selected':''}>${e(t)}</option>`}))}</select></label>`
}
const empty=t=>`<div class="empty">${e(t)}</div>`;
const pressed=active=>'aria-pressed="'+String(active)+'"';
const targets=()=>[...new Set(db.attempts.map(a=>a.target))];
const paint=id=>'t'+(targets().indexOf(attempt(id).target)%4);
function dot(id){return `<span class="dot ${paint(id)}"></span>`}
function status(p){return p.confirmed?`<span class="done">${icon('ok')}已确认 · ${p.confirmed}</span>`:'<span class="wait">待确认</span>'}
function count(list){return `<span class="count">${confirmed(list)} / ${list.length}</span>`}
function meter(list){
  return `<div class="meter" aria-label="已确认 ${confirmed(list)} / ${list.length}"><div style="width:${list.length?confirmed(list)/list.length*100:0}%"></div></div>`
}
function sampleLabel(sid){
  const s=sample(sid);
  return entries(s.aid).filter(x=>norm(x.name)===norm(s.name)).length>1?s.name+' · '+sid:s.name;
}
function caption(j,a){
  if(isSheet(j)&&part(j,a).locations.length)return part(j,a).locations.map(r=>r.label+(r.note?'':' · 未填实录')).join(' / ');
  if(j.kind===GEL){
    const rows=partRows(j,a).filter(r=>!r.marker);
    if(!rows.length)return '未关联样本行';
    const missing=rows.filter(r=>!r.observation).map(r=>'L'+r.pos);
    return missing.length?missing.join('、')+' 缺观察':rows.map(r=>'L'+r.pos).join('、')+' 已有观察';
  }
  const list=entries(a);
  if(j.kind===REPORT)return list.length?list.map(s=>sampleLabel(s.id)+' · '+docs(s.id).length+' 份').join(' / '):'没有关联样本';
  if(j.kind==='Sample register')return list.map(s=>sampleLabel(s.id)).join(' · ')||'没有标签';
  return part(j,a).note||part(j,a).locations.map(x=>x.where||x.label).join(' · ')||j.file||'未登记来源';
}
function top(){
  const name={day:'工作台',work:'当前工作',files:'构建体档案',brief:'收工简报',history:'更改历史',compare:'同类对照'}[page];
  const extra=page==='files'?btn('target',icon('plus')+'新建档案','primary'):
  page==='brief'?btn('export',icon('save')+'英文简报','primary'):page==='history'?btn('return',icon('back')+'返回'):
  btn('new',icon('plus')+'添加记录','primary');
  return `<div class="crumb"><h1>Cloning</h1><span>/</span><b>${name}</b></div>
    <div class="ln-line actions">${page==='history'?'':`<div class="dates">
      ${btn('prev',icon('left'),'flat','aria-label="前一天"')}<input aria-label="记录日期" data-day type="date" value="${day}">${btn('next',icon('right'),'flat','aria-label="后一天"')}</div>`}${extra}</div>`;
}
function workTiles(list){
  return join(list.map(j=>`<section class="sheet lineitem">
    <div class="apart"><span class="over">${j.id}　${e(j.kind)}</span><small>原计划 ${j.date}</small></div>
    <div class="apart"><h2 lang="en">${e(j.title)}</h2>${count(j.parts)}</div>
    ${join(j.parts.map(p=>btn('work:'+j.id+':'+p.aid,`<div class="ln-line">${dot(p.aid)}<strong>${e(tag(p.aid))}</strong></div><span class="which">${e(caption(j,p.aid))}</span>${status(p)}${icon('right')}`,'task')))}
  </section>`));
}
function dayView(){
  const list=forDay(),jobs=allParts(list),older=todo(),prev=db.jobs.filter(j=>j.parts.some(p=>p.confirmed&&p.confirmed<day)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);
  return `<div class="columns"><div class="stack">
    <section class="sheet inset"><div class="apart"><h2>当日记录</h2>${btn('compare','同类对照 '+icon('arrow'),'textual')}<span>已确认 ${count(jobs)} 个参与项</span></div>${meter(jobs)}</section>
    ${list.length?workTiles(list):empty('当天还没有安排。可以添加记录，或打开之前的未完成项。')}
    ${older.length?'<h3>待补记 · 保留原计划日期</h3>'+workTiles(older):''}
    </div><aside class="sheet inset">
    <h3>最近已确认</h3>${join(prev.map(j=>join(j.parts.filter(p=>p.confirmed&&p.confirmed<day).map(p=>btn('file:'+p.aid+':'+j.id,
      `<small>${p.confirmed} · ${j.id}</small><strong>${e(j.title)}</strong><span>${dot(p.aid)} ${e(tag(p.aid))}</span>`,'recent')))))||empty('暂无记录')}
    <h3 class="spacer">次日安排</h3>${join(db.jobs.filter(j=>j.date===shiftDate(day,1)).map(j=>btn('day:'+j.date,`<small>${j.date} · ${j.id}</small><strong>${e(j.title)}</strong>`,'recent')))||empty('尚未安排')}
    </aside></div>`
}
function relatedFiles(j){
  const a=attempt(aid),items=enrolled(aid).filter(x=>x.id!==j.id&&x.date!==day);
  if(!items.length)return '';
  return `<section class="sheet related">
    <div class="inset"><h3>${dot(aid)} ${e(a.target)} · ${e(a.no)}</h3><small>本次尝试 · 其他日期</small></div>
    ${join(items.slice(0,6).map(x=>btn('work:'+x.id+':'+aid,`<span><small>${x.date}　·　${x.id}</small><b>${e(x.kind)}</b></span>${icon('right')}`,'related-item')))}
    <div class="inset">${btn('file:'+aid+':'+j.id,'全部档案 '+icon('arrow'),'textual')}</div></section>`
}
function sidebar(j){
  const list=forDay(),all=allParts(list);
  const jobButton=x=>btn('work:'+x.id,`<span class="aparts"><span class="mono">${x.id}</span>${confirmed(x.parts)===x.parts.length?'<span class="done">'+icon('ok')+' 完成</span>':count(x.parts)}</span>
    <strong lang="en">${e(x.title)}</strong><span class="members">${join(x.parts.map(p=>'<span>'+dot(p.aid)+e(attempt(p.aid).target)+'</span>'))}</span>`,'choice',pressed(j?.id===x.id));
  return `<aside class="sheet side"><div class="inset"><div class="apart"><h3>当日清单</h3><div class="ln-line"><small>参与项</small>${count(all)}</div></div>${meter(all)}</div>
    <div class="choices">${join(list.map(jobButton))||empty('当日无安排')}
    ${j&&j.date!==day?'<small class="label">原计划 '+j.date+'</small>'+jobButton(j):''}</div>
    <div class="inset sidebarfoot">${btn('overview',icon('calendar')+'返回工作台','soft full')}</div>
    </aside>`
}
function focusTabs(j){
  return `<div class="focus-tabs">${join(j.parts.map(p=>btn('focus:'+p.aid,`${dot(p.aid)}<b>${e(attempt(p.aid).target)}</b><span>${e(attempt(p.aid).no)}</span>${p.confirmed?'<span class="done">'+icon('ok')+'已确认</span>':'<span class="wait">待确认</span>'}`,'owner',pressed(aid===p.aid))))}</div>`
}
let demoPhoto='';
function picture(j){
  if(j.image)return j.image;
  if(j.id==='CL-015'&&j.file==='Gel_01_demo.png'){
    if(!demoPhoto)demoPhoto=illustration().src.data;
    return demoPhoto;
  }
  return '';
}
function shared(j){
  const photo=j.kind===GEL?picture(j):'';
  return `<section class="source">
    <div class="ln-line">${photo?btn('photo',`<img alt="完整原图缩略图" src="${photo}">`,'thumb','aria-label="查看整胶"'):icon('file')}
    <div class="grow">${field('source','共同文件 · '+j.parts.length+' 个参与项',j.file,'File name or folder',j.image?'readonly':'')}</div>
    ${j.kind===GEL?`<div class="ln-line">${photo?btn('photo',icon('expand')+(showImage?'收起':'看整胶'),'soft'):''}${j.image?'':btn('image','附原图','soft')}<input data-imgfile type="file" hidden accept="image/png,image/jpeg,image/webp"></div>`:''}</div>
    ${showImage&&photo?`<figure><img src="${photo}" alt="未裁切的整胶原图"><figcaption>完整原图 · 含所有组 · ${j.image?e(j.file):'虚构示意图'}</figcaption></figure>`:''}
    </section>`
}
function planView(j){
  return `<div class="inset stack">
    <div class="apart"><h3>原计划 ${j.date}</h3><small>${e(j.kind)}</small></div>
    ${field('protocol','已有 Protocol 或记录模板版本',j.protocol,'Document and version')}
    ${field('plan','计划记录内容 · English',j.plan,'What to document')}
    ${isSheet(j)?`<h3>本项记录对象</h3>${join(j.parts.map(p=>`<div class="ln-line"><b>${e(tag(p.aid))}</b>${join(p.locations.map(r=>btn('entry:'+j.id+':'+p.aid+':'+r.id,e(r.label)+' '+icon('arrow'),'soft')))||'<small>无对象</small>'}</div>`))}`:''}
    <h3>参与档案</h3>${join(j.parts.map(p=>`<div class="apart border"><div><b>${dot(p.aid)} ${e(tag(p.aid))}</b><small>${e(attempt(p.aid).file)}</small></div>${field('node:'+p.aid,'对应的档案节点',p.node,'Section name')}${status(p)}</div>`))}
    ${btn('members',icon('plus')+'补充参与档案','soft')}
  </div>`;
}
function lanes(j,p){
  const rows=partRows(j,aid),ids=rows.filter(r=>!r.marker);
  return `<div class="stack lanes"><div class="apart"><h3>泳道记录</h3>
    ${btn('lane',icon('plus')+'添加泳道','quiet')}</div>
    <div class="refbar"><span>Expected pattern</span><b>${e(p.ref||'未关联')}</b><small>本组参照 · 仅索引</small>${btn('ref','修改','textual')}</div>
    ${rows.some(r=>r.marker)?'':'<small class="wait">未登记 Marker</small>'}
    <div class="gridrows"><div class="lanegrid legend"><span>位置 / 样本</span><span>实际观察</span><span>本人判断</span></div>
    ${join(rows.map(r=>{
      const pos='L'+r.pos,loc=btn('editlane:'+r.id,`<span class="mono">${pos}</span><b>${r.marker?'Marker':e(sampleLabel(r.sid))}</b>`,'position','aria-label="修改 '+pos+' 归属"');
      if(r.marker)return `<div class="lanegrid marker" data-pos="${r.pos}">${loc}${field('obs:'+r.id,pos+' Marker 来源',r.observation,'Marker source')}<span class="muted">${icon('layers')} 全组共用</span></div>`;
      return `<div class="lanegrid" data-pos="${r.pos}">${loc}
        ${field('obs:'+r.id,pos+' 观察',r.observation,'Observation')}
        ${field('judge:'+r.id,pos+' 判断',r.judgement,'Assessment')}
        ${r.ref?'<small class="exception">本行独立参照 · '+e(r.ref)+'</small>':''}
      </div>`
    }))}</div>
    ${ids.length?'':empty('当前档案还没有关联泳道。')}
    <small>只显示本组和全部 Marker，保留原泳道号。点位置可更正归属或单独指定参照。</small>
  </div>`
}
function locations(j,id,edit){
  const rows=part(j,id).locations;
  if(!edit&&isSheet(j))return join(rows.map(r=>rowDetails(j,r,id)));
  return join(rows.map(r=>`<div class="report"><div class="apart"><b>${e(r.label)}</b>${edit?btn('location:'+r.id,'更正','textual'):''}</div>
    <small>${e(r.file||j.file||'未关联文件')}　·　${e(r.where||'未登记位置')}</small>
    ${r.note?'<p>'+e(r.note)+'</p>':''}</div>`))
}
function simple(j){
  if(![REPORT,'Sample register'].includes(j.kind))return `<div class="stack">
    <div class="apart"><h3>本档案的文件与位置</h3>${btn('location',icon('plus')+'登记原表位置','quiet')}</div>
    ${locations(j,aid,true)||empty('可以分别登记已有文件、表中位置或原文段落。')}
  </div>`;
  return `<div class="stack">
    <div class="apart"><h3>${j.kind===REPORT?'样本与报告':'档案中的样本'}</h3>${btn('sample',icon('plus')+'登记样本','quiet')}</div>
    ${join(entries(aid).map(s=>`<div class="border stack"><div class="apart"><b>${e(s.name)}　<small>原标签 ${e(s.label||'—')} · ${s.id}</small></b>
    ${btn('detail:'+s.id,'查看样本 '+icon('arrow'),'textual')}</div>
    ${j.kind===REPORT?reportList(s)+btn('report:'+s.id,icon('plus')+'登记报告','soft'):''}</div>`))||empty('尚无样本记录')}
    </div>`
}
function refs(j,id){
  const links=j.links.filter(l=>l.aid===id);
  const others=db.jobs.flatMap(x=>x.links.filter(l=>l.source===j.id&&l.from===id).map(l=>({x,l})));
  const item=(x,a,l)=>btn('file:'+a+':'+x.id,`<span>${l.state==='Recorded'?'实际引用':'计划引用'} · ${x.id} · ${e(tag(a))}</span><small>${e(x.title)} · ${e(l.snapshot||'未填文件')} · ${e(l.version)} ${l.sid?' / '+e(sample(l.sid).name)+' · '+e(l.sid)+' '+e(l.external):''}</small>`,'recent');
  return `<details><summary>整份记录的关联　${links.length+others.length}</summary>
    <div class="stack"><b>本记录引用</b>${join(links.map(l=>item(findJob(l.source),l.from,l)))||empty('没有来源关联')}
    ${btn(page==='files'?'link:'+j.id:'link',icon('link')+'关联已有记录','soft')}<b>引用本记录</b>${join(others.map(({x,l})=>item(x,l.aid,l)))||empty('未被引用')}</div></details>`;
}
function workView(){
  const j=findJob(jobID);
  if(!j)return `<section class="sheet inset stack">${empty('此日还没有安排记录。')}${btn('new','添加记录','primary')}</section>`;
  if(!part(j,aid))aid=(j.parts.find(x=>!x.confirmed)||j.parts[0]).aid;
  const p=part(j,aid);
  if(isSheet(j))return sheetView(j,p);
  return `<div class="workspace"><div class="stack">${sidebar(j)}${relatedFiles(j)}</div><section class="sheet ledger">
    <div class="apart inset"><div><div class="over">${j.id}　/　${e(j.kind)}</div><h2 lang="en">${e(j.title)}</h2></div>
    <div class="switch">${btn('plan','计划','',pressed(mode==='plan'))}${btn('actual','实际记录','',pressed(mode==='actual'))}</div></div>
    ${mode==='plan'?planView(j):`
      ${shared(j)}${focusTabs(j)}
      <div class="inset stack">
      <div class="apart"><span><strong>${e(tag(aid))}</strong><small>${e([p.node,j.protocol].filter(Boolean).join(' · ')||'无版本记录')}</small></span>${btn('file:'+aid+':'+j.id,'回查档案 '+icon('arrow'),'textual')}</div>
      ${j.kind===GEL?lanes(j,p):simple(j)}
      ${field('note','本组记录与偏差 · English',p.note,'Notes or deviations')}
      </div><div class="apart confirm">
      <div><small>原计划 ${j.date}</small>${p.confirmed?status(p):'<small>确认日 '+day+'</small>'}</div>
      <label class="check"><input type="checkbox" data-confirm="${aid}" ${p.confirmed?'checked':''}>${e(attempt(aid).target)} 记录已完成</label></div>
      <div class="links">${refs(j,aid)}<details><summary>共用备注与文件位置　${p.locations.length}</summary>
      <div class="stack">${field('common','共同备注 · 所有参加档案可见',j.common,'Shared notes in English')}
      ${[GEL,REPORT,'Sample register'].includes(j.kind)?locations(j,aid,true)+btn('location',icon('plus')+'登记本组文件位置','soft'):''}</div></details></div>`}
    </section></div>`;
}
function reportList(s){
  return join(docs(s.id).map(r=>`<div class="report"><div class="ln-line">${icon('file')}<b>${e(r.file)}</b></div><small>${r.date} · ${r.id} · ${e(r.type)}</small>${r.note?'<div>'+e(r.note)+'</div>':''}</div>`))||empty('暂无报告')
}
function samplePane(){
  const list=entries(aid);
  if(!list.some(x=>x.id===activeSample))activeSample=list[0]?.id||'';
  const s=sample(activeSample);
  const listRefs=db.jobs.flatMap(j=>j.links.filter(l=>l.sid===s?.id).map(l=>({j,l})));
  return `<div class="inset stack">
    <div class="apart"><h3>样本与报告</h3>${btn('sample',icon('plus')+'登记样本','soft')}</div>
    ${!s?empty('本次尝试没有样本记录'):`<div class="ln-line">${join(list.map(x=>btn('detail:'+x.id,e(x.name)+' · '+x.id,'soft',pressed(s.id===x.id))))}</div>
    <div class="apart"><h2>${e(s.name)}</h2><small>原标签 ${e(s.label||'—')}　·　登记于 ${s.created}</small></div>
    <div class="apart border"><h3>报告原件索引</h3>${btn('report:'+s.id,icon('plus')+'登记报告','quiet')}</div>${reportList(s)}
    <div class="apart border"><h3>本人结论与实物登记</h3>${btn('review:'+s.id,'填写 / 更正','soft')}</div>
    <div class="info"><div><small>本人记录</small><b>${e(s.review)}</b> ${e(s.reviewDate)}</div>
      <div><small>依据</small>${e(s.basis||'未登记')}</div>
      <div><small>Benchling 编号</small><b>${e(s.bench||'未登记')}</b></div><div><small>实物位置</small>${e(s.storage||'未登记')}</div></div>
    <h3>原图位置</h3>${join(enrolled(aid).flatMap(j=>j.rows.filter(r=>r.sid===s.id).map(r=>btn('work:'+j.id+':'+aid+':'+r.pos,icon('arrow')+j.id+' · L'+r.pos+' · '+e(j.file||'未填文件'),'soft'))))||empty('未关联原图位置')}
    <h3>后续引用</h3>${join(listRefs.map(({j,l})=>btn('work:'+j.id+':'+l.aid,e([j.id,l.state,j.title,tag(l.aid)].join(' · ')),'soft')))||empty('暂无引用')}`}</div>`
}
function archiveItem(j){
  const p=part(j,aid),rows=partRows(j,aid);
  return `<article class="node ${linkedJob===j.id?'current':''}" data-node="${j.id}">
    <div class="apart"><small>${j.date} · ${j.id} · ${e(p.node||j.kind)}</small>${status(p)}</div>
    <div class="apart"><b lang="en">${e(j.title)}</b>${btn('work:'+j.id+':'+aid,'打开记录 '+icon('arrow'),'textual')}</div>
    <div class="muted">${icon('file')} ${e(j.file||'未登记文件')} ${e(j.protocol)}</div>
    ${j.kind===GEL?`<small>本组参照　${e(p.ref||'未关联')}　·　完整原图见共同记录</small>
      ${join(rows.map(r=>btn('work:'+j.id+':'+aid+':'+r.pos,`<b>L${r.pos}　${r.marker?'Marker':e(sampleLabel(r.sid))}</b>
        <span>${e(r.observation||'未记录')}${r.judgement?' · '+e(r.judgement):''}${r.ref?' / '+e(r.ref):''}</span>`,'rowlink')))}`:''}
    ${j.common?'<p>'+e(j.common)+'</p>':''}${locations(j,aid,false)}
    ${p.note?'<p>'+e(p.note)+'</p>':''}${refs(j,aid)}</article>`
}
function fileView(){
  const a=attempt(aid)||db.attempts[0];aid=a.id;
  const group=db.attempts.filter(b=>b.target===a.target).reverse(),items=enrolled(aid);
  return `<div class="workspace">
    <aside class="sheet side"><div class="inset stack"><h3>目标构建体</h3>
    <div class="lookup">${field('lookup','按 Benchling 编号查找','','DEMO-017')}${btn('lookup',icon('arrow'),'soft','aria-label="查编号"')}</div></div>
    <div class="choices">${join(targets().map(name=>{
      const list=db.attempts.filter(b=>b.target===name);
      return btn('file:'+list.at(-1).id,`<b>${dot(list[0].id)} ${e(name)}</b><span>${list.length} 次尝试</span>`,'choice',pressed(a.target===name))
    }))}</div></aside>
    <section class="sheet ledger"><div class="inset stack">
    <div class="apart"><h2>${dot(aid)} ${e(a.target)}</h2>${btn('attempt',icon('plus')+'新增尝试','soft')}</div>
    <div class="ln-line">${join(group.map(b=>btn('file:'+b.id,e(b.no+' · '+b.design),'soft',pressed(b.id===aid))))}</div>
    <div class="design"><div class="ln-line">${icon('file')}<b>${e(a.file||'设计文件待补')}</b></div>
    <small>${a.date}　·　${a.parent?('源自 '+e(attempt(a.parent).no)+'　·　'+(attempt(a.parent).design===a.design?'沿用设计':'更换设计')):'首次登记'} ${e(a.reason||'')}</small></div>
    <div class="apart"><div class="switch">${btn('timeline','档案历史','',pressed(archiveSection==='history'))}${btn('samples','样本与报告 · '+entries(aid).length,'',pressed(archiveSection==='samples'))}</div>
    ${btn('archiveDownload',icon('save')+'英文档案','textual')}</div></div>
    ${archiveSection==='samples'?samplePane():'<div class="timeline">'+(join(items.map(archiveItem))||empty('该次尝试尚未关联工作。'))+'</div>'}
    </section></div>`;
}
function briefData(){
  const sections=briefSections(day),gaps=[];
  for(const j of db.jobs.filter(j=>j.date===day||j.parts.some(p=>p.confirmed===day))){
    if(!j.file)gaps.push(j.id+' · No source file recorded.');
    for(const p of j.parts){
      const prefix=j.id+' · '+tag(p.aid)+' · ';
      if(j.kind===GEL){
        const list=partRows(j,p.aid);
        if(!list.some(r=>r.marker))gaps.push(prefix+'No marker on file.');
        if(!list.some(r=>!r.marker))gaps.push(prefix+'No sample positions on file.');
        for(const r of list.filter(r=>!r.marker&&!r.observation))gaps.push(prefix+'L'+r.pos+' · Observation missing.');
      }
      if(j.kind===REPORT)for(const s of entries(p.aid)){
        if(!docs(s.id).length)gaps.push(prefix+s.name+' · No report on file.');
        else if(s.review===decisions[0])gaps.push(prefix+s.name+' · No owner review recorded.');
      }
    }
  }
  for(const s of db.samples.filter(s=>s.reviewDate===day)){
    sections[2].lines.push([tag(s.aid),s.name,s.id,s.review,s.basis,s.bench,s.storage].filter(Boolean).join(' · '));
  }
  sections.push({title:'Documentation gaps',lines:gaps});
  return sections;
}
const follow=()=>db.notes.find(n=>n.date===day)?.text||'';
function briefView(){
  return `<section class="sheet reportpage"><div class="over">LABNOTE　/　CLONING　/　${day}</div><h2>Daily record</h2>
    ${join(briefData().map(s=>`<section lang="en"><h3>${s.title}</h3>
      ${s.lines.length?'<ul>'+join(s.lines.map(l=>'<li>'+e(l)+'</li>'))+'</ul>':'<small>None recorded.</small>'}</section>`))}
    <label class="field"><span>Analysis &amp; follow-up</span><textarea lang="en" data-field="follow" rows="3" maxlength="1600" placeholder="Add your analysis notes and follow-up plans in English">${e(follow())}</textarea></label>
    </section>`;
}
function logView(){
  return `<section class="sheet inset stack"><h2>本地更改历史</h2>${join(db.logs.slice().reverse().map(l=>`<div class="border">
    <small>记录日 ${l.day} · 保存于 ${e(l.time)}</small><b>${e(l.object)}　·　${e(l.action)}</b><p>${e(l.before||'—')} → ${e(l.after||'—')}</p></div>`))||empty('示例还没有更改。')}</section>`
}
function footer(){
  $('[data-foot]').textContent=dirty?'改动仅在本页 · 离开前请保存副本':'虚构示例 · 未连接正式库';
}
function message(t='',error=false){
  const box=$('[data-alert]');box.textContent=t;box.hidden=!t;box.classList.toggle('error',error)
}
function draw(){
  root.querySelectorAll('nav button').forEach(b=>{b.setAttribute('aria-pressed',String(page===b.dataset.go));b.classList.add('cursor-interaction')});
  $('[data-top]').innerHTML=top();message(notice);notice='';
  $('main').innerHTML=panel?formView():({day:dayView,work:workView,compare:compareView,files:fileView,brief:briefView,history:logView}[page])();
  footer();
}
