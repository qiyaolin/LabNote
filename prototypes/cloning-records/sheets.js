// Existing document entries and user-authored references. No procedure is inferred.
let selectedEntry='',showTogether=true,backToEntry=null;
const specialKind=k=>[GEL,REPORT,'Sample register'].includes(k);
const isSheet=j=>!!j&&!specialKind(j.kind);
const citedBy=(j,a,id)=>db.jobs.flatMap(other=>(other.citations||[]).filter(c=>c.source===j.id&&c.from===a&&c.id===id).map(c=>({other,c})));
const cites=(j,a,id)=>(j.citations||[]).filter(c=>c.aid===a&&c.dest===id);
const rowAt=(j,a,id)=>part(j,a)?.locations.find(r=>r.id===id);
const rowKey=(j,a,id)=>[j.id,a,id].join(' / ');
function demoSheets(){
  const fragments=findJob('CL-004'),digest=findJob('CL-005'),group=findJob('CL-006');
  fragments.columns=['Notebook ID'];
  fragments.parts[0].confirmed='';
  fragments.plan='Compare entries with their original labels.';
  const [first,second]=fragments.parts[0].locations;
  Object.assign(first,{alias:'A-17',note:'Original label retained.',values:['N-14 / 04'],assessment:'Label verified.'});
  Object.assign(second,{alias:'A-18',note:'Handwritten label on page 5.',values:['N-14 / 05'],assessment:''});
  Object.assign(fragments.parts[1].locations[0],{label:'Fragment C',alias:'I-23',note:'Label transcribed from the register.',values:['N-16 / 02']});
  const item=(id,label,alias,where,note)=>({id,label,alias,where,note,file:'',values:[]});
  digest.parts[0].locations=[item('D1','Backbone entry','BB-14','Page 2','Original entry on file.')];
  group.parts[0].locations=[item('D1','Coral entry','AS-1','Coral, row 1','Three source entries cited in the notebook.')];
  group.parts[1].locations=[item('D1','Indigo entry','AS-2','Indigo, row 2','Partial documentation.')];
  group.links=[];group.citations=[];
  function example(j,to,dest,source,from,id){
    j.citations??=[];
    j.citations.push({aid:to,dest,source,from,id,state:'Recorded',capture:captureRow(db,source,from,id)});
  }
  example(group,'A3','D1',fragments.id,'A3','D1');
  example(group,'A3','D1',fragments.id,'A3','D2');
  example(group,'A3','D1',digest.id,'A3','D1');
  example(group,'B1','D1',fragments.id,'B1','D3');
  const idx=findJob('CL-009');
  idx.parts[0].locations=[item('D1','Archived entry','DEMO-017','Index, row 1','Original index label retained.')];
  example(idx,'A3','D1',fragments.id,'A3','D1');
}
demoSheets();

function categoryFields(){
  const options=[...new Set([...types,...db.jobs.map(j=>j.kind)])].sort().concat([['custom','＋ 自定义记录类别']]);
  const layouts=db.jobs.filter(j=>j.columns?.length).map(j=>[j.id,j.id+' · '+j.title+' / '+j.columns.join(', ')]);
  return sel('kind','记录类别',options,panel.category||'Other reference')+
    '<div hidden data-custom-kind>'+field('customName','自定义英文类别','','Record category')+'</div>'+
    '<div data-layout>'+sel('layout','复用已有栏名 · 不复制内容、参与档案或引用',[['','空白记录'],...layouts],panel.layout||'')+'</div>';
}
function rowText(j,r,includeNotes=true){
  return [r.id,r.label,r.alias,r.where,includeNotes?r.note:'',includeNotes&&r.assessment?'Owner interpretation · '+r.assessment:'',
    ...(j.columns||[]).map((k,i)=>r.values?.[i]?k+' · '+r.values[i]:'')].filter(Boolean).join(' / ');
}
function rowDetails(j,r,id){
  return `<div class="row-description">
    <b>${e(r.label)}　${r.id} · ${e(r.alias||'无原标签')}</b>
    <small>${e(r.file||j.file||'未登记原件')} ${e(r.where)}</small>
    <div>${e(r.note||'未记观察')}</div>
    ${r.assessment?'<div>'+e(r.assessment)+'</div>':''}
    ${(j.columns||[]).map((k,i)=>r.values?.[i]?'<small>'+e(k)+' · '+e(r.values[i])+'</small>':'').join('')}
    <div class="ln-line">${btn('entry:'+j.id+':'+id+':'+r.id,'打开本行 '+icon('arrow'),'textual')}
    <small>引用 ${cites(j,id,r.id).length}　被引用 ${citedBy(j,id,r.id).length}</small></div>
  </div>`;
}
function worksheetRows(j,p){
  const active=rowAt(j,p.aid,selectedEntry)||p.locations[0];
  selectedEntry=active?.id||'';
  const many=j.parts.length>1,shown=many&&showTogether?j.parts:[p];
  const lines=shown.flatMap(a=>a.locations.map(r=>({a,r})));
  const entry=({a,r})=>{
    const current=a===p&&r===active;
    const n=cites(j,a.aid,r.id).length,m=citedBy(j,a.aid,r.id).length;
    return btn('selectrow:'+a.aid+':'+r.id,`<span class="item-name"><b>${e(r.label)}</b><small>${dot(a.aid)}${e(attempt(a.aid).target)} · ${e(attempt(a.aid).no)} · ${r.id}</small></span>
      <span class="item-alias">${e(r.alias||'—')}</span>
      <span class="item-text">${e(r.note||'尚未填写')}</span>
      <span class="item-count">${n?'引用 '+n:''}${n&&m?' / ':''}${m?'被引 '+m:''}${!n&&!m?'—':''} ${icon('right')}</span>`,
      'item-row',pressed(current)+' data-row-id="'+a.aid+'-'+r.id+'"');
  };
  return `<div class="apart"><div class="ln-line"><h3>记录对象</h3><span class="muted">${lines.length} 条</span></div>
    <div class="ln-line">${btn('compare','同类对照','textual')}${many?btn('together',showTogether?'只看 '+e(attempt(p.aid).target):'集中查看','textual'):''}
    ${btn('location',icon('plus')+'新增对象','quiet')}</div></div>
    ${!p.locations.length?empty('当前档案还没有对象。新增时只写入所选档案。'):''}
    ${lines.length?`<div class="item-table">
      <div class="item-row row-head"><span>对象 / 所属档案</span><span>原标签</span><span>实际记录</span><span>行间引用</span></div>
      ${join(lines.map(entry))}</div>`:''}
    ${active?editor(j,p,active):''}`;
}
function fieldNote(key,label,value='',placeholder=''){
  return `<label class="field"><span>${e(label)}</span><textarea data-field="${e(key)}" rows="2" maxlength="1000" lang="en" placeholder="${e(placeholder)}">${e(value)}</textarea></label>`;
}
function editor(j,p,r){
  const custom=j.columns||[];
  return `<section class="object-edit stack" data-inspector="${r.id}">
    <div class="apart"><div><small>${dot(p.aid)} ${e(tag(p.aid))}　/　${r.id}</small><h3>${e(r.label)}</h3></div>
      <div class="ln-line">${btn('location:'+r.id,'编辑名称与出处','textual')}${btn('column',icon('plus')+'字段','soft')}</div></div>
    <div class="object-meta">
      ${field('raw:'+r.id,'原始标签',r.alias,'Original label')}
      ${join(custom.map((col,i)=>field('ex'+i+':'+r.id,col,r.values?.[i],'Add text')))}
      <div class="source-position"><small>原件位置</small><span>${e(r.file||j.file||'未指定')} ${e(r.where)}</span></div></div>
    <div class="text-pair">
      ${fieldNote('content:'+r.id,'实际记录 · English',r.note,'Recorded observations')}
      ${fieldNote('interpretation:'+r.id,'本人解释 · English',r.assessment,'Interpretation, if any')}
    </div>
    ${citationsView(j,p,r)}
  </section>`
}
function citationsView(j,p,r){
  const refs=cites(j,p.aid,r.id),back=citedBy(j,p.aid,r.id);
  const heading=`<div class="apart"><div class="ln-line"><b>引用 ${refs.length}</b><span class="muted">被引用 ${back.length}</span></div>
      ${btn('cite:'+r.id,icon('link')+'引用已有记录','textual')}</div>`;
  const used=refs.map(c=>{
    const x=c.capture;
    const current=captureRow(db,c.source,c.from,c.id);
    const changed=Object.keys(current).some(key=>JSON.stringify(current[key])!==JSON.stringify(x[key]));
    return `<div class="citation">
      ${btn('jump:'+c.source+':'+c.from+':'+c.id,`<span><small>${c.state==='Recorded'?'实际引用':'计划引用'} · ${e(c.source)} · ${e(tag(c.from))} · ${e(c.id)}</small><b>${e(x.label)}　${e(x.alias)}</b></span>${icon('arrow')}`,'trace')}
      <details><summary>引用时的内容 ${changed?'<span class="wait">原记录有更改</span>':''}</summary>
        <small>${e([x.date,x.file,x.where,x.version,x.design].filter(Boolean).join(' · '))}</small><div>${e(x.note||'无观察记录')}</div><div>${e(x.assessment)}</div>
        ${join(x.columns.map((k,i)=>'<small>'+e(k)+' · '+e(x.values[i]||'—')+'</small>'))}
        ${btn('uncite:'+j.citations.indexOf(c),'移除此引用','textual')}</details></div>`
  });
  const usedBy=back.map(({other,c})=>{
    const target=rowAt(other,c.aid,c.dest);
    return btn('jump:'+other.id+':'+c.aid+':'+c.dest,`<span><small>${c.state==='Recorded'?'引用此行':'计划引用此行'} · ${other.id} · ${e(tag(c.aid))} · ${c.dest}</small>
      <b>${e(other.kind)}　/　${e(target.label)}</b></span>${icon('arrow')}`,'trace')
  });
  return `<div class="citations">${heading}${join(used)}${join(usedBy)}</div>`;
}
function citeForm(j,dest){
  const r=rowAt(j,aid,dest);
  const groups=[];
  for(const other of db.jobs.filter(isSheet)){
    for(const p of other.parts){
      const rows=p.locations.filter(x=>other!==j||p.aid!==aid||x.id!==dest);
      if(!rows.length)continue;
      groups.push(`<fieldset class="source-choices"><legend>${e(tag(p.aid))} · ${other.id} / ${e(other.title)}</legend>
        ${join(rows.map(x=>`<label class="pick"><input type="checkbox" name="cite-row" value="${other.id}|${p.aid}|${x.id}">
          <span>${e(x.label)} · ${x.id} ${e(x.alias)}<small>${e([x.file||other.file,x.where,other.protocol].filter(Boolean).join(' · '))}</small></span></label>`))}</fieldset>`);
    }
  }
  return `<div class="design"><small>写入 ${j.id} / ${dest}</small><b>${e(r.label)}</b></div>
    ${sel('relationship','只登记本人已知的关系',[['Recorded','已有记录中的引用'],['Planned','计划中的引用']])}
    <small>可选多行。每行保留当时的内容和版本，原记录的确认状态不变。</small>
    ${join(groups)||empty('还没有其他可引用的对象。')}`
}
function removeCitationForm(j,id){
  const c=j.citations[+id];
  return `<div>移除 ${e(c.capture.label)}（${c.source} / ${c.id}）与本行的引用关系？原记录保留，移除后本行不再保留该份引用快照。</div>`;
}
function saveSheetDialog(kind,j,id){
  if(kind==='column'){
    const title=val('column',true),cols=j.columns||[];
    check(!cols.some(x=>norm(x)===norm(title)),'已有同名字段。');
    j.columns=[...cols,title];
    for(const a of j.parts)for(const r of a.locations)r.values=[...(r.values||cols.map(()=>'')),''];
    log('Field added',j.id,'',title);return;
  }
  if(kind==='uncite'){
    const c=j.citations[+id];check(c?.aid===aid,'所选记录已发生变化。');
    log('Reference removed',rowKey(j,aid,c.dest),rowKey(findJob(c.source),c.from,c.id),'');
    j.citations.splice(+id,1);return;
  }
  check(rowAt(j,aid,id),'当前对象不存在。');
  const keys=[...root.querySelectorAll('[name="cite-row"]:checked')].map(x=>x.value);
  check(keys.length,'请选择已有记录。');
  const state=val('relationship',true);
  const picked=keys.map(value=>{
    const [source,from,sid]=value.split('|');
    const capture=captureRow(db,source,from,sid);
    check(!cites(j,aid,id).some(c=>c.source===source&&c.from===from&&c.id===sid&&c.state===state),
      '已引用 '+source+' / '+sid+'。请取消重复选项。');
    return {aid,dest:id,source,from,id:sid,state,capture};
  });
  j.citations??=[];
  for(const c of picked){
    j.citations.push(c);log('Reference added',rowKey(j,aid,id),'',state+' / '+rowKey(findJob(c.source),c.from,c.id));
  }
}
function sheetChange(j,k,id,v){
  const row=rowAt(j,aid,id),name=rowKey(j,aid,id);
  if(!row)return;
  if(k.startsWith('ex')){
    const i=Number(k.slice(2));row.values??=j.columns.map(()=>'');
    if(row.values[i]!==v){log(j.columns[i],name,row.values[i],v);row.values[i]=v}
  }else{
    const prop={raw:'alias',content:'note',interpretation:'assessment'}[k];
    row[prop]??='';
    update(row,prop,v,name);
    const cell=$('[data-row-id="'+aid+'-'+id+'"] '+(k==='raw'?'.item-alias':'.item-text'));
    if(cell&&k!=='interpretation')cell.textContent=v||(k==='raw'?'—':'尚未填写');
  }
}
function sheetView(j,p){
  const owner=attempt(p.aid);
  return `<div class="workspace"><div class="stack">${sidebar(j)}${relatedFiles(j)}</div>
    <section class="sheet ledger">
    <div class="apart inset"><div><div class="over">${j.id}　/　${e(j.kind)}</div><h2 lang="en">${e(j.title)}</h2></div>
      <div class="switch">${btn('plan','计划','',pressed(mode==='plan'))}${btn('actual','实际记录','',pressed(mode==='actual'))}</div></div>
    ${mode==='plan'?planView(j):`
      ${focusTabs(j)}
      <div class="inset stack sheet-inset">
        ${backToEntry?'<div>'+btn('backentry',icon('back')+'返回 '+e(backToEntry.job)+' / '+e(backToEntry.id),'textual')+'</div>':''}
        ${worksheetRows(j,p)}
        <div class="apart">
          <span><strong>${dot(aid)} ${e(tag(aid))}</strong><small>${e([p.node,j.protocol].filter(Boolean).join(' · '))}</small></span>
          ${btn('file:'+aid+':'+j.id,'回查档案 '+icon('arrow'),'textual')}</div>
        ${field('note','本组记录与偏差 · English',p.note,'Notes or deviations')}
      </div>
      <div class="apart confirm"><div><small>原计划 ${j.date}</small>${p.confirmed?status(p):'<small>确认日 '+day+'</small>'}</div>
        <label class="check"><input type="checkbox" data-confirm="${aid}" ${p.confirmed?'checked':''}>${e(owner.target)} 记录已核对</label></div>
      <div class="links">${refs(j,p.aid)}</div>
      <div class="links"><details ${j.file?'':'open'}><summary>共同记录 · ${e(j.file||'原件待补')}</summary>
        ${shared(j)}${field('common','共同备注 · 所有参与档案可见',j.common,'Shared notes in English')}</details>
      </div>`}</section></div>`
}

// The index reads existing entries. Grouping never joins records or copies confirmation dates.
let compareKind='',compareAll=false;
function compareView(){
  const docs=db.jobs.filter(isSheet);
  const kinds=[...new Set(docs.map(j=>j.kind))].sort();
  if(!kinds.includes(compareKind))compareKind=kinds[0]||'';
  const chosen=docs.filter(j=>j.kind===compareKind&&(compareAll||j.date===day)).sort((x,y)=>y.date.localeCompare(x.date));
  const list=chosen.flatMap(j=>j.parts.flatMap(p=>p.locations.map(r=>({j,p,r}))));
  return `<section class="sheet inset stack">
    <div class="apart"><div><div class="over">Cloning / Records</div><h2>同类记录对照</h2></div>
    ${btn('work',icon('back')+'返回当前工作','soft')}</div>
    <div class="ln-line">${sel('comparison','已有记录类别',kinds,compareKind)}
      <div class="switch">${btn('scope:day','当日','',pressed(!compareAll))}${btn('scope:all','全部日期','',pressed(compareAll))}</div></div>
    <div class="apart"><small>${chosen.length} 份记录 · ${list.length} 个对象 · 各自保留原始归属</small>
    ${btn('copyfields',icon('plus')+'同类空白记录','quiet')}</div>
    <div class="comparison">
      ${list.length?`<div class="compare-line row-head"><span>所属档案 / 日期</span><span>记录对象 / 原标签</span><span>实际记录 / 本人解释</span><span>原件 / 版本</span></div>`:''}
      ${join(list.map(({j,p,r})=>btn('entry:'+j.id+':'+p.aid+':'+r.id,`<span>${dot(p.aid)}<b>${e(tag(p.aid))}</b><small>${j.date} · ${j.id} / ${r.id}</small></span>
        <span><b>${e(r.label)}</b><small>${e(r.alias||'—')}</small></span><span>${e(r.note||'未填写')}<small>${e(r.assessment||'')}</small>
          ${join((j.columns||[]).map((k,i)=>'<small>'+e(k)+' · '+e(r.values?.[i]||'—')+'</small>'))}</span>
        <span>${e(r.file||j.file||'—')}<small>${e(r.where)} ${e(j.protocol)}</small></span>`,'compare-line')))||empty('此范围暂无记录对象。')}
      ${join(chosen.flatMap(j=>j.parts.filter(p=>!p.locations.length).map(p=>btn('work:'+j.id+':'+p.aid,e(tag(p.aid))+' · '+j.id+' · 未登记对象 '+icon('arrow'),'recent'))))}
    </div>
  </section>`
}
