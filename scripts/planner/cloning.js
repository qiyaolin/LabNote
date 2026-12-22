import {subject,uid,includedModules} from './protocol.js';
import {h,join,button,ordinal} from './html.js';

// These are notebook identifiers. Neither a filename nor an alias identifies a target.
const newID = prefix=>uid(prefix).toUpperCase();
export function newDesign(construct_id=newID('CT')) {
  return {construct_id,design_id:newID('DS'),label:'',file:''};
}
export const plasmid = ()=>({...subject(),design:newDesign()});

export function cloningDraft(sample=false) {
  const p={id:uid('P'),kind:'cloning',title:'Cloning',subjects:[plasmid()],items:[]};
  if(sample){
    p.title='Cloning · Atlas';
    p.subjects=['A','B','C'].map((letter,i)=>{
      const s=plasmid();
      s.name='Plasmid '+letter;
      s.design.label=i===1?'v2':'v1';
      if(i!==2)s.design.file='Atlas/'+letter+'/Design.dna';
      return s;
    });
  }
  return p;
}

export function previousDesigns(db){
  const history=new Map();
  for(const p of db.plans.filter(p=>p.kind==='cloning'&&p.status==='active')){
    for(const s of p.subjects){
      if(!history.has(s.design.design_id))history.set(s.design.design_id,{s,plan:p.title});
    }
  }
  return history;
}

export function moduleChoices({template,selected},appending){
  const {modules}=template;
  const included=includedModules(modules,selected);
  const needed=included.length-selected.size;
  const count=included.length;
  return `<div class="module-list">
    <div class="line"><b>选择模块</b><div class="tools">
      ${button('pick-all','全选','quiet')}${button('pick-none','清空选择','quiet')}
    </div></div>
    ${join(modules,(m,i)=>{
      const used=included.includes(m);
      const required=used&&!selected.has(m.id);
      const source=m.link?modules.findIndex(s=>s.id===m.link):-1;
      return `<label class="check module-choice">
        <input type="checkbox" data-pick="${m.id}" ${used?'checked':''} ${required?'disabled':''}>
        <span>${ordinal(i)}　${h(m.title)}</span>
        <small>${required?'随引用加入':source>=0?'引用 '+ordinal(source):m.autoInclude?'全部对象':'手动选择对象'}</small></label>`;
    })}
    <div class="line choice-total"><small aria-live="polite">已选 ${selected.size} 项${needed?'，另含 '+needed+' 项引用来源':''}。${appending?'追加会保留已有表。':'日期留空。'}</small>
      ${button('attach-protocol',(appending?'追加 ':'加入计划 · ')+count+' 项','soft',count?'':'disabled')}
    </div></div>`;
}

function templatePicker(p,db,picking){
  const versions=db.protocols.filter(t=>!t.modules.some(m=>m.template==='imaging'));
  if(!versions.length)return `<p class="context">模板库暂无可用版本。可以先保存草稿，发布通用模板后再回来选用。</p>`;
  return `${p.protocol?`<small>起始版本 · ${h(p.protocol.title)} v${p.protocol.version}</small>`:''}
    <div class="tools design-template">
    <select id="cloning-protocol" aria-label="选用通用 Protocol">
      <option value="">${p.items.length?'从模板追加模块…':'选择模板，整份使用或按需选取…'}</option>
      ${join(versions,t=>`<option value="${t.id}/${t.version}" ${t===picking?.template?'selected':''}>${h(t.title)} · v${t.version} · ${t.modules.length} 项</option>`)}
    </select></div>
    <div id="module-choices">${picking?moduleChoices(picking,p.items.length):''}</div>`;
}

export function cloningSection(p,db,picking) {
  const history=previousDesigns(db);
  const available=[...history.values()].filter(({s})=>!p.subjects.some(row=>row.design.design_id===s.design.design_id));
  return `<div class="panel cloning">
      <div class="line"><h2>本次计划</h2><small id="draft-status">${p.revision?'已保存草稿':'尚未保存'}</small></div>
      <label class="plantitle">计划名称<input maxlength="120" data-field="title" value="${h(p.title)}" placeholder="Plan title"></label>
      <div class="line template-heading"><b>通用 Protocol</b><button class="quiet" data-go="library">打开模板库 →</button></div>
      ${templatePicker(p,db,picking)}
    </div>
    <section class="panel cloning">
      <div class="line"><h2>目标 Plasmid</h2>${button('add-subject','＋ 添加目标','soft')}</div>
      <small class="design-intro">每个目标单独保留设计信息。仅记录文件名或路径，不读取原件。</small>
      ${available.length?`<div class="tools design-template">
        <select id="existing-design" aria-label="选择已定稿的设计"><option value="">从已定稿计划引用设计…</option>
        ${join(available,({s,plan})=>`<option value="${s.design.design_id}">${h(s.name)} · ${h(s.design.label)} · ${h(plan)} · ${s.design.design_id}</option>`)}
        </select>${button('use-design','引用设计','quiet')}</div>`:''}
      ${join(p.subjects,(s,i)=>{
        const d=s.design, fixed=history.has(d.design_id);
        return `<div class="design-row" data-sub="${s.id}">
          <div class="design-columns">
            <span class="num">${ordinal(i)}</span>
            <label>目标名称<input data-field="name" aria-label="目标名称 ${i+1}" value="${h(s.name)}" maxlength="120" placeholder="Plasmid name"></label>
            <label>设计版本<input data-field="design-label" aria-label="设计版本 ${i+1}" value="${h(d.label)}" maxlength="80" placeholder="如 v1" ${fixed?'readonly':''}></label>
            ${button('remove-subject','×','remove',`aria-label="移除目标 ${i+1}"`)}
            <label class="design-file">SnapGene 文件<input data-field="design-file" aria-label="SnapGene 文件 ${i+1}" value="${h(d.file)}" maxlength="2048" placeholder="文件名或路径 · .dna" ${fixed?'readonly':''}></label>
          </div>
          ${fixed?`<div class="line"><small>引用自 ${h(history.get(d.design_id).plan)}</small>${button('new-design','同一目标另建设计版本','quiet')}</div>`:''}
        </div>`;
      })}
    </section>`;
}

export const designLine = s=>`${h(s.design.label||'未标版本')} · ${h(s.design.file||'未提供文件引用')}`;

export function designSummary(p,editing=false) {
  return `<div class="panel design-summary">
    <div class="line"><h2>设计索引</h2><span class="pill">${p.subjects.length} 个目标</span></div>
    ${join(p.subjects,(s,i)=>`<div class="design-ref">
      <div class="line">${editing?button('find-design',h(s.name||'目标 '+ordinal(i))+' ↗','quiet',`data-target="${s.id}" aria-label="定位目标 ${i+1}"`):
        `<b>${h(s.name)}</b>`}<small>${h(s.design.label||'版本待补')}</small></div>
      <small class="${s.design.file?'':'missing'}">${h(s.design.file||'尚未提供文件引用')}</small>
      ${editing?'':`<small>${s.design.construct_id} · ${s.design.design_id}</small>`}
    </div>`)}
    ${editing?'<div class="hint">改名保留文件引用。保存草稿后可继续编辑，不会排入今日工作。</div>':''}
  </div>`;
}
