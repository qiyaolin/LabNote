import {plateMap,mapRows} from './plate.js';
import {currentText} from './protocol.js';
import {linkedValue,tally} from './readings.js';
import {h,join,button,ordinal} from './html.js';
import {cloningSection,designSummary,designLine} from './cloning.js';
import {modularTodayEntries} from './workbench_view.js';
import {constructProgress} from './workbench_engine.js';

const obj = (p,id) => p.subjects.find(s=>s.id===id);
const checked = on => on ? 'checked' : '';
const active = on => on ? 'aria-current="page"' : '';
const shortDate = day => day ? day.slice(5).replace('-','/') : '未定日';
const empty = msg => `<p class="empty">${msg}</p>`;
const dateInput = (day, label, attr) => `<input type="date" aria-label="${label}" value="${day??''}" ${attr}>`;
const pill = (value,neutral=false)=>`<span class="pill${neutral?' neutral':''}">${h(value)}</span>`;
const go = (route,label,kind='')=>`<button class="${kind}" data-go="${route}">${label}</button>`;
const heading = (category,title,tools)=>`<div class="heading line"><div><div class="kicker">${h(category)}</div><h1>${h(title)}</h1></div>
  <div class="tools">${tools}</div></div>`;
const layout = (body,side)=>`<div class="layout"><section>${body}</section><aside>${side}</aside></div>`;
const days = (day)=>`<div class="datebar">${button('previous','‹','','aria-label="前一天"')}${dateInput(day,'查看日期','data-field="day"')}${button('next','›','','aria-label="后一天"')}</div>${button('now','今天','soft')}`;
const rowTag = (p,r)=>`<strong>${h(obj(p,r.subject).name)}</strong>
  <small>${p.kind==='cloning'?designLine(obj(p,r.subject)):h(obj(p,r.subject).source || r.subject)}${r.repeat?' · 本次重测':''}</small>`;
const moduleOrigin = item=>item.origin?`<small class="origin">源模板 · ${h(item.origin.title)} v${item.origin.version}　/　${h(item.origin.moduleTitle)}</small>`:'';

function overview(p) {
  const designs=p.kind==='cloning'?designSummary(p,p.status!=='active'):'';
  if(designs&&!p.items.length)return designs;
  const grouped = new Map();
  for (const item of p.items) {
    for(const day of new Set(item.rows.map(r=>r.day))) {
      if (!grouped.has(day)) grouped.set(day,[]);
      grouped.get(day).push({item, rows:item.rows.filter(r=>r.day===day)});
    }
  }
  return designs+`<div class="panel preview">
    <div class="line"><h2>按日预览</h2>${pill(p.items.length+' 项工作')}</div>
    ${p.protocol?`<p class="context">${h(p.protocol.title)} · v${p.protocol.version}</p>`:''}
    ${'plate' in p?`<div class="countline"><strong>${p.subjects.length}</strong> 个选定孔 · ${h(p.plate||'待填板号')}</div>`:''}
    ${!grouped.size?empty('选择参与对象后，这里会显示每天的安排。'):''}
    <div class="timeline">${join([...grouped.keys()].sort(),d=>`
      <div class="dated"><b>${d||'未定日期'}</b>${join(grouped.get(d),({item,rows})=>`
        <div class="scheduled">${h(item.title||'未命名工作')}
        <small>${join(rows,(r,i)=>(i?'、':'')+h(obj(p,r.subject).name||'未命名')+(r.repeat?'（重测）':''))}</small>
        ${item.link?`<small>引用 · ${h(p.items.find(t=>t.id===item.link).title)}</small>`:''}
        ${item.notes?`<p class="context">${h(currentText(p,item,rows))}</p>`:''}</div>`)}</div>`)}</div>
    <div class="hint">定稿后按天进入今日清单。现场读数先留空，录入与完成确认分别保存。</div>
  </div>`;
}

function moduleTools(items,i) {
  return `<div class="tools sorted">${button('up','↑','quiet',`aria-label="上移模块 ${i+1}" ${i===0?'disabled':''}`)}
    ${button('down','↓','quiet',`aria-label="下移模块 ${i+1}" ${i===items.length-1?'disabled':''}`)}
    ${button('remove-item','移除','quiet')}</div>`;
}

function binding(items,item,i) {
  return `<div class="binding">
    ${i?`<label>引用来源 <select data-field="link" aria-label="引用来源 ${i+1}">
      <option value="">独立工作表</option>
      ${join(items.slice(0,i),(other,n)=>`<option value="${other.id}" ${item.link===other.id?'selected':''}>${ordinal(n)} · ${h(other.title)}</option>`)}
    </select></label>`:''}
    ${item.link?'<small>跟随来源的参与范围，结果只读引用。本表独立确认。</small>':
    `<label class="check"><input type="checkbox" data-field="auto" ${checked(item.autoInclude)}>${'rows' in item?'自动加入新增对象':'默认包含全部对象及以后新增的对象'}</label>`}
  </div>`;
}

function noteInput(item,i) {
  return `<div class="line notefield"><input class="itemnote" data-field="notes" aria-label="计划说明 ${i+1}" value="${h(item.notes)}" maxlength="400" placeholder="计划说明（英文，选填）">
  ${button('insert-names','插入对象名','quiet')}</div>`;
}

function sheetMenu(templates,title) {
  return `<div class="line sectiontitle"><h2>${title}</h2><div class="tools">
    <select id="template" aria-label="工作表模板">${join(templates,t=>`<option value="${t.id}">${t.label}</option>`)}</select>
    ${button('add-item','＋ 添加','soft')}</div></div>`;
}

function library(db) {
  const groups=new Map();
  for(const protocol of db.protocols){
    if(!groups.has(protocol.id))groups.set(protocol.id,[]);
    groups.get(protocol.id).push(protocol);
  }
  const entry=(t,latest)=>`<div class="line listrow"><div>
    <div class="tools">${pill('v'+t.version,!latest)}<small>${h(new Date(t.created).toLocaleDateString('zh-CN'))}</small></div>
    <h3>${h(t.title)}</h3><small>${join(t.modules,(m,i)=>(i?'　·　':'')+ordinal(i)+' '+h(m.title))}</small></div>
    <div class="tools">${latest?go('protocol/'+t.id,'编辑新版','quiet'):''}
      ${t.modules.some(m=>m.template==='imaging')?'':button('use-cloning','用于 Cloning','soft',`data-protocol="${t.id}" data-version="${t.version}"`)}
      ${button('use','用此版建计划 →','soft',`data-protocol="${t.id}" data-version="${t.version}"`)}</div>
    </div>`;
  return heading('Protocol library','Protocol 库',go('protocol','＋ 新建 Protocol','primary'))+
    `<div class="panel intro line"><div><h2>Cloning</h2>
      <p class="muted">按目标引用 SnapGene 设计，选用已发布的通用版本。</p></div>
      ${go('cloning','新建 Cloning 计划 →','soft')}</div>
      <div class="panel intro line"><div><h2>玻底 96 孔板</h2>
      <p class="muted">按本次选定的孔记录成像进度。可在模板中关联独立的工作表。</p></div>
      <div class="tools">${go('plate','直接建计划','quiet')}${go('plate-protocol','创建成像模板','soft')}</div></div>
      <div class="sectiontitle"><h2>已发布的模板</h2></div>`+
    (join([...groups.values()],([latest,...older])=>`<div class="panel">${entry(latest,true)}
      ${older.length?`<details><summary>查看 ${older.length} 个历史版本</summary>${join(older,t=>entry(t,false))}</details>`:''}</div>`)||
      `<div class="panel">${empty('尚未发布通用模板。计划对象、日期和现场结果只保存在各自计划中。')}</div>`);
}

function outline(t) {
  return `<div class="panel"><h2>模块与引用</h2><div class="timeline">
    ${join(t.modules,(m,i)=>`<div class="dated"><b>${ordinal(i)} · ${h(m.title)}</b>
      <small>${m.link?'引用 '+ordinal(t.modules.findIndex(x=>x.id===m.link)):m.autoInclude?'默认包含全部对象':'单独选择对象'}</small>
      ${m.notes?`<p class="context">${h(m.notes)}</p>`:''}</div>`)}</div>
      <p class="hint">只保存通用的工作名称、说明和关联关系。对象名在本次计划中展开，日期、实际结果和完成情况不会进入模板。</p></div>`;
}

function protocolEditor(t,templates) {
  const label=t.version?'编辑新版':'新建 Protocol';
  return heading('Protocol library / v'+(t.version+1),label,go('library','返回模板库')+
    button('publish-protocol','发布 v'+(t.version+1),'primary'))+
    layout(`<div class="panel"><label>通用 Protocol 名称<input data-field="title" maxlength="120" value="${h(t.title)}" placeholder="Protocol name"></label></div>
      ${sheetMenu(templates,'模块顺序')}
      ${join(t.modules,(m,i)=>`<article class="panel sheet" data-item="${m.id}">
        <div class="line"><h2><span class="num">${ordinal(i)}</span>${templates.find(x=>x.id===m.template).label}</h2>${moduleTools(t.modules,i)}</div>
        <label>工作名称<input data-field="item-title" aria-label="工作名称 ${i+1}" maxlength="120" value="${h(m.title)}"></label>
        ${noteInput(m,i)}${binding(t.modules,m,i)}</article>`)}`,outline(t));
}

function plateSection(p) {
  return `<div class="panel">
    <div class="line"><h2>玻底 96 孔板</h2><span id="draft-status" class="muted">${p.revision?'已保存草稿':'尚未保存'}</span></div>
    <div class="formline"><label>计划名称<input data-field="title" maxlength="120" value="${h(p.title)}" placeholder="Live-cell imaging"></label>
      <label>板号<input data-field="plate" maxlength="64" value="${h(p.plate)}" placeholder="Plate ID"></label>
    </div>
    ${plateMap(p.subjects.map(s=>s.well),'select')}
    ${p.subjects.length?`<details class="aliases"><summary>选定孔的样本名与来源（选填）</summary>
      ${join(p.subjects,s=>`<div data-sub="${s.id}"><b>${s.well}</b>
        <input data-field="alias" maxlength="80" aria-label="${s.well} 样本名" placeholder="Sample name" value="${h(s.alias)}">
        <input data-field="source" maxlength="160" aria-label="${s.well} 来源" placeholder="Source ID" value="${h(s.source)}"></div>`)}
    </details>`:''}
    <div class="hint">只统计本次选定的孔。每个孔独立确认，多张图仍计一个孔。</div>
  </div>`;
}

function editItem(p,templates,item,i) {
  const template=templates.find(t=>t.id===item.template);
  const reading=!!template.unit;
  const rowClass=reading?'editrow reading-row':'editrow';
  const selected=new Map(item.rows.map(r=>[r.subject,r]));
  const dateSet=new Set(item.rows.map(r=>r.day));
  return `<article class="panel sheet" data-item="${item.id}">
    <div class="line">
      <label class="check">${p.items.length>1?`<input type="checkbox" aria-label="批量排期 ${i+1}" data-batch="${item.id}">`:''}<span class="num">${ordinal(i)}</span> <b>${template.label}</b> <small>v${template.version}</small></label>
      ${moduleTools(p.items,i)}
    </div>
    ${moduleOrigin(item)}
    <div class="formline">
      <label>工作名称<input data-field="item-title" aria-label="工作名称 ${i+1}" maxlength="120" value="${h(item.title)}" placeholder="Work title"></label>
      <label>统一安排${dateInput(dateSet.size===1?item.rows[0].day:dateSet.size?null:item.defaultDay,'统一安排 '+(i+1),'data-field="all-day"')}</label>
    </div>
    ${noteInput(item,i)}
    ${binding(p.items,item,i)}
    ${reading?`<div class="reading-tally" aria-live="polite">${tally(item.rows,template.unit,'original')}</div>`:''}
    ${p.subjects.length?`<div class="${rowClass} labels"><span>参与对象</span><span>计划日</span>${reading?`<span>已有记录 <span class="unit">${template.unit}</span></span><span>本次</span>`:'<span>结果</span>'}</div>`:empty('先添加本次对象。')}
    ${join(p.subjects,(s,j)=>{
      const r=selected.get(s.id);
      return `<div class="${rowClass}${r?'':' off'}" data-sub="${s.id}">
        <div><label class="check"><input type="checkbox" data-field="include" aria-label="参与 ${i+1}-${j+1}" ${item.link?'disabled':''} ${checked(r)}>
        <span data-ref="${s.id}">${h(s.name||'对象 '+(j+1))}</span></label>
        ${r?linkedValue(p,item,r,'original',null,templates):''}</div>
        ${r?`${dateInput(r.day,'计划日 '+(i+1)+'-'+(j+1),'data-field="row-day"')}
        ${reading?`<input data-field="known" inputmode="decimal" maxlength="24" aria-label="已有记录 ${i+1}-${j+1}" placeholder="选填" value="${h(r.known)}">
        <label class="check"><input type="checkbox" data-field="repeat" ${checked(r.repeat)} aria-label="重测 ${i+1}-${j+1}">重测</label>`:'<small>现场填写</small>'}`:'<span>不参与</span>'}
      </div>`;
    })}
    ${reading?`<small class="tip">已有记录以 ${template.unit} 填写。勾选重测后，旧值仅供对照，引用表等待本次读数。</small>`:''}
  </article>`;
}

function editor(p,db,picking) {
  const {templates}=db;
  const isNew=!p.revision;
  const cloning=p.kind==='cloning';
  const noWork=cloning&&!p.items.length;
  return heading(cloning?'Cloning / Plan':'Experiment planner',cloning?'Cloning 实验计划':isNew?'新建计划':'编辑草稿',
    (isNew&&!p.protocol&&!('plate' in p)?cloning?button('cloning-sample','填入虚构示例','quiet'):
      go('cloning','Cloning 计划','soft')+button('sample','填入 A / B / C 示例','quiet'):'')+
    button('save','保存草稿',noWork?'primary':'')+(noWork?'':button('publish','定稿并排期 →','primary')))+
    layout((cloning?cloningSection(p,db,picking):'plate' in p?plateSection(p):`<div class="panel">
      <div class="line"><h2>本次对象</h2><span id="draft-status" class="muted">${isNew?'尚未保存':'已保存草稿'}</span></div>
      <label class="plantitle">计划名称<input maxlength="120" data-field="title" value="${h(p.title)}" placeholder="输入英文标题，例如 Sample review"></label>
      <div class="subject labels"><span>对象名称</span><span>编号或资料来源（选填）</span></div>
      ${join(p.subjects,(s,i)=>`<div class="subject" data-sub="${s.id}">
        <input aria-label="对象名称 ${i+1}" data-field="name" maxlength="120" placeholder="Sample ${i+1}" value="${h(s.name)}">
        <input aria-label="来源 ${i+1}" data-field="source" maxlength="160" placeholder="Source ID" value="${h(s.source)}">
        ${button('remove-subject','×','remove',`aria-label="移除对象 ${i+1}"`)}</div>`)}
      ${button('add-subject','＋ 添加对象','quiet add')}
    </div>`)+(noWork?'<details class="panel"><summary>单独添加工作表</summary>':'')+
    sheetMenu(templates.filter(t=>'plate' in p||t.id!=='imaging'),'工作表')+`
    ${p.items.length>1?`<div class="batch tools"><span>勾选工作表后批量排期</span>${dateInput(null,'批量日期','id="batch-day"')}${button('batch','应用日期')}</div>`:''}
    ${join(p.items,(item,i)=>editItem(p,templates,item,i))}
    ${noWork?'</details>':p.items.length?'':empty('从模板添加第一份工作表。')}`,
    overview(p));
}

function plateProgress(p,day) {
  return `<div class="panel progress"><div class="line"><h2>${h(p.plate)} · 选定孔进度</h2><small>${day||'当前计划'}</small></div>
    ${join(p.items,item=>{
      const done=item.rows.filter(r=>r.doneDay&&(!day||r.doneDay<=day)).length;
      return `<div class="meter"><div class="line"><b>${h(item.title)}</b><small>${done} / ${item.rows.length} 孔</small></div>
        <progress aria-label="${h(item.title)} 已确认孔数" max="${item.rows.length}" value="${done}"></progress></div>`;
    })}
    <div class="hint">每项工作分别统计本次选定的孔。未选孔、图片和视野数不计入分母。</div>
  </div>`;
}

function progress(p,day) {
  if(p.kind==='modular'){
    const list=constructProgress(p);
    return `<div class="panel progress"><div class="line"><h2>构建体全程进度</h2><small>${day||'当前计划'}</small></div>
      ${join(list,x=>`<div class="meter"><div class="line"><b>${h(x.construct.name)}</b><small>${x.done} / ${x.total}</small></div>
        <progress aria-label="${h(x.construct.name)} 进度" value="${x.done}" max="${Math.max(1,x.total)}"></progress>
        <small>${h(x.currentStage)}</small></div>`)}
      <div class="hint">各构建体按各自实际进度推进，序列确认且够用后独立收尾。</div></div>`;
  }
  if(p.plate)return plateProgress(p,day);
  return `<div class="panel progress"><div class="line"><h2>${p.kind==='cloning'?'计划事项进度':'各对象进度'}</h2><small>${day||'当前计划'}</small></div>
    ${join(p.subjects,s=>{
      const rows=p.items.flatMap(item=>item.rows.filter(r=>r.subject===s.id));
      const count=rows.filter(r=>r.doneDay && (!day||r.doneDay<=day)).length;
      return `<div class="meter"><div class="line"><b>${h(s.name)}</b><small>${count} / ${rows.length}</small></div>
        <progress aria-label="${h(s.name)} 进度" value="${count}" max="${rows.length}"></progress></div>`;
    })}
    <div class="hint">${p.kind==='cloning'?'只统计已确认的事项。目标是否达成仍需另行确认。':'按本计划里各自已确认的工作计数。填写结果不会改变进度。'}</div></div>`;
}

function plans(db) {
  return heading('Experiment planner','实验计划',
      go('modular-sample','模块化 Cloning 示例','soft')+
      go('modular','＋ 模块化实验计划','primary')+
      go('library','从 Protocol 新建','quiet')+
      go('cloning','简易 Cloning','quiet')+
      go('plate','96 孔板成像','quiet')+
      go('new','＋ 新建计划','quiet'))+
    `<div class="panel list">${join(db.plans,p=>{
      const modular=p.kind==='modular';
      const subText=modular
        ? `模块化计划 · ${p.objects.constructs.length} 个构建体 · ${p.objects.fragments.length} 个片段 · ${p.modules.length} 个模块`
        : (p.kind==='cloning'?'Cloning · '+p.subjects.length+' 个目标':p.subjects.length+' 个对象')+'　·　'+p.items.length+' 项工作';
      const openRoute=modular
        ? (p.status==='draft'?'edit/':'execute/')+p.id
        : (p.status==='draft'?'edit/':'plan/')+p.id;
      return `<div class="line listrow">
      <div><div class="tools">${pill(p.status==='draft'?'草稿':'已定稿',p.status==='draft')}${modular?pill('可执行工作台'):''}<small>${p.id}</small></div>
      <h3>${h(p.title)}</h3><small>${subText}</small></div>
      <div class="tools">${modular?'':button('reuse','复用工作表','quiet',`data-plan="${p.id}"`)}
      ${go(openRoute,p.status==='draft'?'继续编辑':'查看计划 →','soft')}</div>
    </div>`;
    })||empty('还没有保存的计划。可点右上角「模块化 Cloning 示例」立即体验完整计划工作台。')}</div>`;
}

function today(db,day) {
  const mod=modularTodayEntries(db,day);
  const tasks=[...mod.tasks],past=[...mod.past],later=[...mod.later],included=[...mod.included];
  for (const p of db.plans.filter(p=>p.status==='active'&&p.kind!=='modular')) {
    for(const item of p.items) {
      const rows=item.rows.filter(r=>r.day===day);
      if(rows.length){
        if(!included.includes(p))included.push(p);
        const count=rows.filter(r=>r.doneDay && r.doneDay<=day).length;
        tasks.push(`<div class="line listrow">
          <div><div class="tools"><small>${h(p.title)}${p.plate?" · "+h(p.plate):""}</small>${pill(count+' / '+rows.length+(p.plate?' 孔已确认':' 已确认'),count!==rows.length)}</div>
          <h3>${h(item.title)}</h3><p class="muted">${join(rows,(r,i)=>(i?'　':'')+h(obj(p,r.subject).name)+
              (r.doneDay&&r.doneDay<=day?' ✓':r.value&&r.valueDay<=day?' · 已录入':r.repeat?' · 待重测':r.known?' · 已有记录':item.unit?' · 待读数':' · 待确认'))}</p></div>
          ${go('execute/'+p.id+'/'+item.id,'打开工作表 →','soft')}</div>`);
      }
      for(const r of item.rows){
        if(r.day===day || (r.doneDay && r.doneDay<=day))continue;
        const list=r.day && r.day<day?past:later;
        list.push(`<div class="line reminder"><div>${h(obj(p,r.subject).name)} · ${h(item.title)}<small>${h(p.title)} · ${r.day||'未定日'}</small></div>${go('plan/'+p.id,'回到计划','quiet')}</div>`);
      }
    }
  }
  return heading('Daily workspace',day===db.today?'今日工作':'当日工作',days(day))+
    layout(`<div class="panel list"><div class="line"><h2>按计划进行</h2>${pill(tasks.length+' 项工作')}</div>
      ${tasks.join('')||empty('这一天没有排定的工作。')}${go('brief','查看英文草稿 →','quiet add')}</div>
      ${past.length?`<div class="panel"><h2>原计划日待确认</h2>${past.join('')}</div>`:''}
      ${later.length?`<div class="panel"><h2>后续与未定日</h2>${later.join('')}</div>`:''}`,
      join(included,p=>`<div class="caption">${h(p.title)}</div>`+progress(p,day))||go('plans','查看实验计划','soft'));
}

function history(p,events) {
  const rows=[];
  for(const event of events) {
    for(const edit of event.edits||[event]){
      const item=p.items.find(i=>i.id===edit.item);
      const label=item?`${h(item.title)} / ${h(obj(p,edit.subject).name)}　`:'';
      let desc;
      if(edit.action==='record') desc=h(edit.before.value||'空白')+' → '+h(edit.after.value||'空白')+' '+item.unit;
      if(edit.action==='move') desc=(edit.before.day||'未定日')+' → '+(edit.after.day||'未定日');
      if(edit.action==='confirm') desc=edit.after.doneDay?'确认完成 · '+edit.after.doneDay+' · v'+edit.after.adopted:'撤销完成确认';
      if(edit.action==='publish') desc='本次计划定稿 · v1';
      if(edit.action==='save') desc='保存草稿';
      rows.push(`<div class="event">${label}${desc}<small>${h(new Date(event.at).toLocaleString('zh-CN'))} · #${event.revision}</small></div>`);
    }
  }
  return `<details class="panel"><summary>查看变更记录</summary>${rows.join('')}</details>`;
}

function plan(p,mode,events,day,focus) {
  const original=mode==='original', executing=mode==='execute';
  const nav=join([['original','原计划'],['plan','当前安排'],['execute','执行']],([id,label])=>
    `<button data-go="${id}/${p.id}" ${active(id===mode)}>${label}</button>`);
  const items=p.items.filter(i=>!executing || ((!focus||i.id===focus)&&i.rows.some(r=>r.day===day)));
  const sheets=join(items,(item,i)=>{
    const rows=item.rows.filter(r=>!executing||r.day===day);
    const kind=item.unit?'浓度 '+item.unit:'观察记录（英文）';
    const caption=original?['原计划日',kind]:executing?[kind,'完成范围']:['当前安排','实际记录'];
    return `<article class="panel sheet" data-item="${item.id}">
      <div class="line"><h2><span class="num">${ordinal(p.items.indexOf(item))}</span>${h(item.title)}</h2>
      <small>${item.unit?'浓度 · '+item.unit:'观察记录（英文）'} · v${item.templateVersion} · ${rows.length} 个对象</small></div>
      ${moduleOrigin(item)}
      ${item.notes?`<p class="description">${h(currentText(p,item,rows))}</p>`:''}
      ${p.plate?`<p class="description">${h(p.plate)} · 玻底 96 孔板</p>`+
        mapRows(p,rows,executing?'confirm':mode,executing?day:null):''}
      ${item.unit?`<div class="reading-tally" aria-live="polite">${tally(rows,item.unit,mode,day)}</div>`:''}
      <div class="workrow labels"><span>参与对象</span><span>${caption[0]}</span><span>${caption[1]}</span></div>
      ${join(rows,r=>{
        const who=h(obj(p,r.subject).name);
        const future=r.valueDay && r.valueDay>day;
        const later=r.doneDay && r.doneDay>day;
        const prior=r.known?`<small class="prior">${r.repeat?'旧值仅供对照':'已有记录'} · ${h(r.known)} ${item.unit}</small>`:'';
        let cells;
        if(original) cells=`<span>${r.originalDay||'未定日'}</span><span class="blank">${r.repeat?'待重测':r.known?'已有记录':'现场填写'}</span>`;
        else if(executing) cells=`<div><input data-field="value" aria-label="${who} ${kind}" ${item.unit?'inputmode="decimal" maxlength="24"':'maxlength="400"'}
          placeholder="${future?'当日未录入':r.repeat?'待重测':r.known?'仅填本次新值':'留空'}" value="${future?'':h(r.value)}" ${future?'disabled':''}>${future?'<small>后续已有记录</small>':r.valueDay && r.valueDay!==day?`<small>所属日 ${r.valueDay}</small>`:''}</div>
          <label class="check"><input type="checkbox" data-field="done" aria-label="${who} 确认完成" ${checked(!later&&r.doneDay)} ${later?'disabled':''}>${later?'当日未确认':'按 v'+r.version+' 完成'}</label>`;
        else cells=`<div>${r.doneDay?`<b>${r.day||'未定日'}</b>`:dateInput(r.day,who+' 当前安排','data-field="move"')}
          <small>v${r.version}　原定 ${r.originalDay||'未定日'}</small></div>
          <div>${r.doneDay?pill('已确认 · v'+r.adopted):pill('待确认',true)}
          <small>${r.value?h(r.value)+' '+item.unit+' · '+shortDate(r.valueDay):r.repeat?'待重测':r.known?'尚无新读数':'尚无结果'}</small></div>`;
        return `<div class="workrow" data-sub="${r.subject}"><div>${rowTag(p,r)}${prior}${linkedValue(p,item,r,mode,day)}</div>${cells}</div>`;
      })}
      ${executing||original?'':`<div class="tools dates">${join([...new Set(rows.map(r=>r.day).filter(Boolean))].sort(),d=>button('open-day',shortDate(d)+' 执行 →','quiet',`data-date="${d}"`))}</div>`}
    </article>`;
  });
  const toolbar=original?'':button('apply',executing?'保存现场记录':'保存日期变更','primary','disabled');
  return heading('Plan / '+p.id,p.title,executing?days(day):go('plans','所有计划'))+
    layout(`<div class="line subhead"><div class="seg">${nav}</div>${toolbar}</div>
      ${p.protocol?`<p class="context">来源 · ${h(p.protocol.title)} v${p.protocol.version}</p>`:''}
      ${executing?`<p class="context">记录日期 ${day}。填写并勾选实际完成的对象后，一次保存。</p>`:''}
      ${sheets||`<div class="panel">${empty('本日没有对应工作。请在当前安排中选择计划日。')}</div>`}
      <div class="tools lower">${go('today','今日工作','soft')}${go('brief','查看英文草稿 →','quiet')}
      ${focus?go('execute/'+p.id,'本计划当日全部工作','quiet'):''}</div>
      ${original?'':history(p,events)}`,
    original?overview({...p,items:p.items.map(item=>({...item,rows:item.rows.map(r=>({...r,day:r.originalDay}))}))}):
      progress(p,executing?day:null)+(p.kind==='cloning'?designSummary(p):''));
}

function paper(note) {
  return `<div lang="en" class="paper"><h2>${h(note.title)}</h2>${join([['plan','Plan'],['data','Recorded values & observations'],['completed','Confirmed work'],['pending','Pending confirmation']],([key,label])=>
    note[key].length?`<section><h3>${h(label)}</h3>${join(note[key],line=>`<p>${h(line)}</p>`)}</section>`:'')}</div>`;
}

function trace(sources) {
  return `<details class="panel"><summary>回查工作表与数据来源</summary>
    ${join(sources,item=>item.kind==='modular'
      ? `<div class="event"><b>${h(item.project)}（模块化计划）</b>
          <small>${item.plan} · 修订 #${item.revision} · 涉及 ${item.modules.length} 个模块</small>
          ${join(item.modules,m=>`<p>${h(m.title)} · 计划日 ${m.day||'未定日'}${m.originalDay&&m.originalDay!==m.day?'（原定 '+m.originalDay+'）':''}</p>`)}
          ${go('execute/'+item.plan,'回到可执行工作台 →','quiet')}</div>`
      : `<div class="event"><b>${h(item.project)} / ${h(item.title)}</b>
      <small>${item.plan} · ${item.id} · ${item.template} v${item.templateVersion}${item.protocol&&!item.origin?' · '+h(item.protocol.title)+' v'+item.protocol.version:''}</small>
      ${moduleOrigin(item)}
      ${join(item.rows,r=>`<p>${h(r.subject.name)} · ${h(r.subject.source||r.subject.id)} · 原定 ${r.originalDay||'未定日'}
        ${r.adopted?' · 采用 v'+r.adopted:''}${r.value?' · '+h(r.value)+' '+item.unit+' ('+r.valueDay+')':''}
        ${r.subject.design?`<small>${r.subject.design.construct_id} · ${r.subject.design.design_id} · ${designLine(r.subject)}</small>`:''}
        ${r.known?`<small>已有记录 · ${h(r.known)} ${item.unit}${r.repeat?'（本次重测）':''}</small>`:''}
        ${r.reference?`<small>引用 ${h(r.reference.title)} · ${r.reference.value?h(r.reference.value)+' '+r.reference.unit+' ('+(r.reference.kind==='known'?'已有记录':r.reference.valueDay)+')':r.reference.kind==='repeat'?'待重测':'当时未填写'}</small>`:''}</p>`)}
      ${go('plan/'+item.plan,'查看当前计划 →','quiet')}</div>`)}</details>`;
}

function brief(db,day,result) {
  const {note,before,draft,sources}=result;
  const same=JSON.stringify(note)===JSON.stringify(before);
  const status=draft?'归档预览':same?'已归档':'英文草稿';
  const related=db.plans.filter(p=>sources.some(item=>item.plan===p.id));
  const bars=join(related,p=>`<div class="caption">${h(p.title)}</div>`+progress(p,day));
  return heading('Daily review','收工简报',days(day))+
    layout(sources.length?`<article class="panel">${pill(status)}${paper(note)}</article>
      ${before&&!same?`<details class="panel"><summary>对照上一次归档</summary>${paper(before)}</details>`:''}
      ${trace(sources)}`:`<div class="panel">${empty('这一天没有计划或现场记录。')}${go('today','返回清单','soft')}</div>`,
      sources.length?`<div class="panel"><h2>${draft?'核对本次预览':'试用库归档'}</h2>
        <p class="context">${draft?'请核对日期、数值、来源和完成范围。确认后写入隔离试用库。':same?'此版本已归档。':'预览前请确认正式正文使用英文。只有本人确认后才会写入试用库档案。'}</p>
        ${before&&!draft&&!same?'<label>更正原因（英文）<input id="reason" maxlength="400"></label>':''}
        ${draft&&before?`<p>${h(result.reason)}</p>`:''}
        <div class="tools">${draft?button('approve','确认归档','primary')+button('cancel-stage','返回'):same?go('archive','查看历史版本','soft'):button('stage','预览归档内容 →','primary')}</div>
        </div>`+bars:'');
}

function archive(db) {
  return heading('Archive','已归档',go('brief','返回收工简报'))+
    `<section class="archive">${join(db.archives,(a,i)=>`<details class="panel" ${i===0?'open':''}>
      <summary>${a.record.date}　${h(a.reason)} <small>${h(new Date(a.at).toLocaleString('zh-CN'))}</small></summary>
      ${paper(a.record)}${trace(a.sources)}</details>`)||empty('尚无已归档的记录。')}</section>`;
}

export {editor, overview, plans, today, plan, brief, archive, library, outline, protocolEditor};
