import * as view from './views.js';
import {refreshReadings} from './readings.js';
import {cloningDraft,plasmid,newDesign,moduleChoices,previousDesigns} from './cloning.js';
import {uid,subject,row,moduleFor,sheetFor,startPlan,appendModules,addSubject,dropSubject,syncMembers,setLink,moveModule,canRemove} from './protocol.js';
import {workbenchView} from './workbench_view.js';
import {mountGelStudios} from './workbench_photo.js';
import {blankModularPlan,sampleModularPlan,makeModule,makePaletteModule,makeContextModule} from './workbench_sample.js';
import {parseTemps,parseBands} from './workbench_engine.js';

const $ = s=>document.querySelector(s);
let db,day,route,draft,review,dirty=false,locked=false,messageTimer,sessionToken='';
let picking=null;
let wbState=null; // { plan, mode: 'draft'|'execute'|'original', focus: modId|null }
const plan = () => db.plans.find(p=>p.id===route.split('/')[1]);
const main = $('#main');

function readSession() {
  const hash=location.hash.slice(1);
  if(hash.startsWith('session=')){
    const params=new URLSearchParams(hash);
    const token=params.get('session')||'';
    if(token){
      sessionToken=token;
      window.history.replaceState(null,'','#');
    }
  }
}

function updateModeBadge() {
  const badge=$('.demo');
  if(!badge||!db)return;
  if(db.mode==='private'){
    badge.replaceChildren(document.createElement('i'),document.createTextNode(' 私人实验库 · '+(db.notebookName||'LabNote-Private')));
    badge.classList.add('is-private');
  }
}

function notify(message,error=false) {
  clearTimeout(messageTimer);
  const el=$('#message');
  el.textContent=message;
  el.hidden=!message;
  el.classList.toggle('error',error);
  if(!error)messageTimer=setTimeout(()=>{el.hidden=true;},3500);
}

function authHeaders() {
  const headers={};
  if(sessionToken)headers['X-LabNote-Session']=sessionToken;
  return headers;
}

async function uploadImage(file) {
  const headers=authHeaders();
  headers['X-LabNote']='planner';
  headers['X-File-Name']=encodeURIComponent(file.name||'gel-photo.png');
  headers['Content-Type']=file.type||'application/octet-stream';
  const response=await fetch('/api/upload',{method:'POST',headers,body:file});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'实拍胶图上传失败。');
  return data;
}

function attachGelStudios() {
  if(!wbState)return;
  mountGelStudios(main,wbState,{
    authHeaders,
    uploadImage,
    notify,
    markDirty:()=>mark(true),
    redraw:()=>redrawWorkbench(),
  });
}

async function request(body) {
  const headers=authHeaders();
  if(body){
    headers['Content-Type']='application/json';
    headers['X-LabNote']='planner';
  }
  const response=body
    ? await fetch('/api/action',{method:'POST',headers,body:JSON.stringify(body)})
    : await fetch('/api/state',{headers});
  const data=await response.json();
  if (!response.ok) throw new Error(data.error||'无法保存，请核对输入。');
  return data;
}

function ask(title,message,action) {
  const dialog=$('#modal');
  $('#question').textContent=title;
  $('#detail').textContent=message;
  $('#proceed').textContent=action;
  dialog.showModal();
  return new Promise(resolve=>{
    dialog.oncancel=()=>resolve(false);
    $('#cancel').onclick=()=>{dialog.close();resolve(false);};
    $('#proceed').onclick=()=>{dialog.close();resolve(true);};
  });
}

const type = id=>db.templates.find(t=>t.id===id);
function create(sample=false) {
  const subjects=sample?['A','B','C'].map(k=>subject('Plasmid '+k,'Card '+k)):[subject()];
  const item=sheetFor(type('reading'),subjects,day,true);
  const items=[item];
  if(sample){
    item.rows[0].known='0.00';
    Object.assign(item.rows[2],{known:'11.20',repeat:true});
    const review=sheetFor(type('check'),subjects,day,true);
    review.title='Reference review';
    setLink(review,item.id);
    items.push(review);
  }
  return {id:uid('P'),title:sample?'CL-15 · Sample measurements':'',subjects,items};
}

function plateName(p,s) {
  return (p.plate.trim()?p.plate.trim()+' / ':'')+s.well+(s.alias?.trim()?' · '+s.alias.trim():'');
}
function pick(p,well) {
  const chosen=p.subjects.find(s=>s.well===well);
  if(chosen)dropSubject(p,chosen.id);
  else {
    const s={...subject(),well};
    s.name=plateName(p,s);
    addSubject(p,s);
    p.subjects.sort((a,b)=>a.well.localeCompare(b.well));
  }
}
function newPlate(sample=false) {
  const p=startPlan({modules:[moduleFor(type('imaging'))]},day);
  p.title='Live-cell imaging';
  if(sample){
    p.plate='PL-02';
    for(const w of ['B03','B04'])pick(p,w);
  }
  return p;
}

function mark(changed) {
  dirty=changed;
  if($('#draft-status'))$('#draft-status').textContent=dirty?'有未保存的改动':(wbState?.mode==='execute'?'现场记录已保存':'已保存草稿');
  const save=$('[data-act=apply]');
  if(save)save.disabled=!dirty;
}

function redrawWorkbench(restoreSelector=null,selPos=null) {
  if(!wbState)return;
  const scroll=window.scrollY;
  const batch=[...document.querySelectorAll('[data-wb-batch]:checked')].map(c=>c.dataset.wbBatch);
  const batchDay=$('#wb-batch-day')?.value;
  main.innerHTML=workbenchView(wbState.plan,wbState.mode,day,wbState.focus,wbState.insertAfter||null,{
    objTab:wbState.objTab||'constructs',
    collapsed:wbState.collapsed||(wbState.collapsed=new Set()),
    openTcEditors:wbState.openTcEditors||(wbState.openTcEditors=new Set()),
  });
  if(batchDay&&$('#wb-batch-day'))$('#wb-batch-day').value=batchDay;
  for(const c of document.querySelectorAll('[data-wb-batch]'))c.checked=batch.includes(c.dataset.wbBatch);
  attachGelStudios();
  window.scrollTo(0,scroll);
  if(restoreSelector){
    const el=main.querySelector(restoreSelector);
    if(el){
      el.focus({preventScroll:true});
      if(selPos!=null&&typeof el.setSelectionRange==='function'&&el.type!=='number'){
        try{el.setSelectionRange(selPos,selPos);}catch{}
      }
    }
  }
}

function redraw() {
  const batch=[...document.querySelectorAll('[data-batch]:checked')].map(c=>c.dataset.batch);
  const date=$('#batch-day')?.value;
  const template=$('#template')?.value;
  if(!draft.modules)syncMembers(draft);
  main.innerHTML=draft.modules?view.protocolEditor(draft,db.templates):view.editor(draft,db,picking);
  if(template)$('#template').value=template;
  if(date&&$('#batch-day'))$('#batch-day').value=date;
  for(const c of document.querySelectorAll('[data-batch]'))c.checked=batch.includes(c.dataset.batch);
  mark(true);
}

async function show(target,{date=day,initial=null,force=false,selection=null}={}) {
  if(!force && dirty && !await ask('离开当前页面？','还有未保存的改动。返回后可以先保存。','放弃改动'))return;
  const [mode,id,focus]=target.split('/');
  const current=db.plans.find(p=>p.id===id);
  let content,edit=null,report=null,nextWb=null;
  if(mode==='modular'||mode==='modular-sample'||(mode==='edit'&&current?.kind==='modular')){
    const p=initial||(mode==='edit'?structuredClone(current):mode==='modular-sample'?sampleModularPlan(date):blankModularPlan(date));
    nextWb={plan:p,mode:'draft',focus:null};
    content=workbenchView(p,'draft',date,null);
  } else if(['plan','original','execute'].includes(mode)&&current?.kind==='modular'&&current.status==='active'){
    const wbMode=mode==='original'?'original':'execute';
    const p=structuredClone(current);
    nextWb={plan:p,mode:wbMode,focus:focus||null};
    content=workbenchView(p,wbMode,date,focus||null);
  } else if(mode==='library'){
    content=view.library(db);
  } else if(mode==='protocol'||mode==='plate-protocol'){
    const base=db.protocols.find(t=>t.id===id);
    if(id&&!base)throw new Error('找不到选定的 Protocol。');
    const plate=mode==='plate-protocol';
    edit=base?structuredClone(base):{id:uid('T'),version:0,title:plate?'Live-cell imaging':'',
      modules:[moduleFor(type(plate?'imaging':'check'))]};
    content=view.protocolEditor(edit,db.templates);
  } else if(['new','cloning','plate'].includes(mode)||(mode==='edit'&&current?.status==='draft')){
    edit=initial|| (mode==='edit'?structuredClone(current):mode==='plate'?newPlate():
      mode==='cloning'?cloningDraft():create());
    content=view.editor(edit,db,selection);
  } else if(mode==='today'){
    content=view.today(db,date);
  } else if(mode==='brief'){
    report=await request({action:'note',day:date});
    content=view.brief(db,date,report);
  } else if(mode==='archive'){
    content=view.archive(db);
  } else if(['plan','original','execute'].includes(mode)&&current?.status==='active'){
    const {history}=await request({action:'history',id});
    content=view.plan(current,mode,history,date,focus);
  } else {
    target='plans';
    content=view.plans(db);
  }
  day=date;route=target;draft=edit;review=report;wbState=nextWb;dirty=!!initial||mode==='modular-sample';picking=selection;
  main.innerHTML=content;
  attachGelStudios();
  if(dirty)mark(true);
  const tab=['library','protocol','plate-protocol'].includes(mode)?'library':
    ['today','brief','archive'].includes(mode)?mode:'plans';
  for(const b of document.querySelectorAll('nav button')){
    if(b.dataset.go===tab)b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  }
  window.history.replaceState(null,'','#'+route+'?'+day);
  window.scrollTo(0,0);
}

function changeDraft(input,key) {
  const items=draft.modules||draft.items;
  const item=items.find(i=>i.id===input.closest('[data-item]')?.dataset.item);
  const id=input.closest('[data-sub]')?.dataset.sub;
  const obj=draft.subjects?.find(s=>s.id===id);
  const r=item?.rows?.find(r=>r.subject===id);
  switch(key){
    case 'title':draft.title=input.value;break;
    case 'design-label':obj.design.label=input.value;break;
    case 'design-file':obj.design.file=input.value;break;
    case 'plate':
    case 'alias':
      if(key==='plate')draft.plate=input.value;
      else obj.alias=input.value;
      for(const s of draft.subjects){
        s.name=plateName(draft,s);
        for(const ref of document.querySelectorAll(`[data-ref="${s.id}"]`))ref.textContent=s.name;
      }
      break;
    case 'name':
    case 'source':
      obj[key]=input.value;
      if(key==='name')for(const ref of document.querySelectorAll(`[data-ref="${id}"]`))ref.textContent=obj.name||'未命名';
      break;
    case 'item-title':
      item.title=input.value;
      for(const heading of document.querySelectorAll(`[data-read-title="${item.id}"]`))
        heading.textContent=item.title;
      for(const option of document.querySelectorAll(`[data-field=link] option[value="${item.id}"]`))
        option.textContent=String(items.indexOf(item)+1).padStart(2,'0')+' · '+item.title;
      break;
    case 'notes':item.notes=input.value;break;
    case 'auto':item.autoInclude=input.checked;break;
    case 'link':
      setLink(item,input.value);redraw();return;
    case 'include':
      if(input.checked)item.rows.push(row(obj,item.defaultDay));
      else item.rows=item.rows.filter(x=>x!==r);
      redraw();return;
    case 'known':
    case 'repeat':
      r[key]=key==='known'?input.value:input.checked;
      refreshReadings(input.closest('.sheet'),item,type(item.template).unit,r);
      break;
    case 'all-day':
      item.defaultDay=input.value||null;
      item.rows.forEach(r=>r.day=input.value||null);
      redraw();return;
    case 'row-day':
      r.day=input.value||null;
      input.closest('[data-item]').querySelector('[data-field=all-day]').value=
        item.rows.every(other=>other.day===r.day)?r.day||'':'';
      break;
  }
  mark(true);
  $('aside').innerHTML=draft.modules?view.outline(draft):view.overview(draft);
}

function edits() {
  const changes=[];
  for(const el of main.querySelectorAll('.workrow[data-sub]')){
    const item=plan().items.find(i=>i.id===el.closest('[data-item]').dataset.item);
    const r=item.rows.find(r=>r.subject===el.dataset.sub);
    const fields={subject:r.subject,item:item.id,day};
    const move=el.querySelector('[data-field=move]');
    const value=el.querySelector('[data-field=value]');
    const done=el.querySelector('[data-field=done]');
    if(move&&(move.value||null)!==r.day)changes.push({...fields,action:'move',day:move.value||null});
    if(value&&!value.disabled&&value.value!==r.value)changes.push({...fields,action:'record',value:value.value});
    if(done&&!done.disabled&&done.checked!==!!r.doneDay)changes.push({...fields,action:'confirm',done:done.checked});
  }
  return changes;
}

function editAction(action,b) {
  const id=b.closest('[data-sub]')?.dataset.sub;
  const itemId=b.closest('[data-item]')?.dataset.item;
  const items=draft.modules||draft.items;
  switch(action){
    case 'find-design':{
      const row=$(`.design-row[data-sub="${b.dataset.target}"]`);
      const inputs=[...row.querySelectorAll('input:not([readonly])')];
      (inputs.find(input=>!input.value.trim())||inputs[0]).focus();
      row.scrollIntoView({block:'center'});
      return;
    }
    case 'pick-well':
      pick(draft,b.dataset.well);redraw();
      $(`[data-well="${b.dataset.well}"]`).focus({preventScroll:true});return;
    case 'clear-wells':
      draft.subjects=[];
      for(const item of items)item.rows=[];
      break;
    case 'up':
    case 'down':
      moveModule(items,items.findIndex(i=>i.id===itemId),action==='up'?-1:1);break;
    case 'insert-names':{
      const field=b.closest('.notefield').querySelector('input');
      if(field.value.length+10>field.maxLength)throw new Error('说明超过 400 字符。');
      field.setRangeText('{subjects}',field.selectionStart,field.selectionEnd,'end');
      changeDraft(field,'notes');field.focus();return;
    }
    case 'add-subject':{
      const next=draft.kind==='cloning'?plasmid():subject();
      addSubject(draft,next);
      redraw();$(`[data-sub="${next.id}"] input`).focus();return;
    }
    case 'pick-all':
    case 'pick-none':
      picking.selected=new Set(action==='pick-all'?picking.template.modules.map(m=>m.id):[]);
      $('#module-choices').innerHTML=moduleChoices(picking,draft.items.length);
      $(`[data-act="${action}"]`).focus({preventScroll:true});
      return;
    case 'attach-protocol':{
      const first=items.length;
      appendModules(draft,picking.template,picking.selected);
      picking=null;
      redraw();
      $(`[data-item="${items[first].id}"]`).scrollIntoView({block:'start'});
      notify(`已加入 ${items.length-first} 项。可在本次计划中单独修改。`);
      return;
    }
    case 'use-design':{
      const ref=previousDesigns(db).get($('#existing-design').value);
      if(!ref)throw new Error('请先选择要引用的设计。');
      const empty=draft.subjects.find(s=>!s.name&&!s.design.label&&!s.design.file);
      const target=empty||subject();
      target.name=ref.s.name;
      target.design={...ref.s.design};
      if(!empty)addSubject(draft,target);
      break;
    }
    case 'new-design':{
      const s=draft.subjects.find(s=>s.id===id);
      s.design=newDesign(s.design.construct_id);
      redraw();$(`[data-sub="${id}"] [data-field=design-label]`).focus();return;
    }
    case 'remove-subject':
      dropSubject(draft,id);
      break;
    case 'add-item':{
      const template=type($('#template').value);
      const item=draft.modules?moduleFor(template):sheetFor(template,draft.subjects,day,!items.length);
      items.push(item);redraw();
      $(`[data-item="${item.id}"] [data-field=item-title]`).focus();return;
    }
    case 'remove-item':
      canRemove(items,itemId);
      items.splice(items.findIndex(i=>i.id===itemId),1);
      break;
    case 'batch':{
      const selected=[...document.querySelectorAll('[data-batch]:checked')];
      if(!selected.length)throw new Error('请先勾选要分配日期的工作表。');
      const date=$('#batch-day').value;
      if(!date)throw new Error('请先选定分配日期。');
      for(const box of selected){
        const item=items.find(i=>i.id===box.dataset.batch);
        item.defaultDay=date;
        item.rows.forEach(r=>r.day=date);
        box.checked=false;
      }
      break;
    }
  }
  redraw();
}

async function action(b) {
  if(b.dataset.go)return show(b.dataset.go);
  const key=b.dataset.act;
  switch(key){
    case 'clear-wells':
      if(await ask('清空选定孔？','当前草稿里各孔的名称、来源和安排也会一并移除。','清空选择'))editAction(key,b);
      return;
    case 'toggle-well':{
      const s=plan().subjects.find(x=>x.well===b.dataset.well);
      b.closest('.sheet').querySelector(`[data-sub="${s.id}"] [data-field=done]`).click();
      return;
    }
    case 'publish-protocol':{
      const {id,title,version,modules}=draft;
      if(!title.trim()||!modules.length||modules.some(i=>!i.title.trim()))throw new Error('请填写模板名称和至少一项完整的工作。');
      if(!await ask('发布通用版 v'+(version+1)+'？','用于以后新建的计划。已有草稿、原计划和已归档记录都保持原版。','发布'))return;
      db=await request({action:'protocol',op:crypto.randomUUID(),rev:version,protocol:{id,title,modules}});
      await show('library',{force:true});
      notify('通用版本已发布。');return;
    }
    case 'use-cloning':
    case 'use':{
      const base=db.protocols.find(t=>t.id===b.dataset.protocol&&t.version===Number(b.dataset.version));
      if(key==='use-cloning')return show('cloning',{
        selection:{template:base,selected:new Set(base.modules.map(m=>m.id))}
      });
      const next=startPlan(base,day);
      next.title=base.title;
      return show('plate' in next?'plate':'new',{initial:next});
    }
    case 'cloning-sample':
      if(dirty && !await ask('载入虚构示例？','将替换尚未保存的输入。','载入'))return;
      return show('cloning',{initial:cloningDraft(true),force:true});
    case 'sample':
      if(dirty && !await ask('载入虚构示例？','将替换尚未保存的输入。','载入'))return;
      return show('new',{initial:create(true),force:true});
    case 'reuse':{
      const base=db.plans.find(x=>x.id===b.dataset.plan);
      const cloning=base.kind==='cloning';
      const modules=base.items.map(i=>{
        const m={id:i.id,template:i.template,notes:'',link:i.link,autoInclude:i.autoInclude,
          title:cloning?type(i.template).title:i.title};
        if(i.origin){
          m.origin={...i.origin};
          m.title=i.origin.moduleTitle;
        }
        return m;
      });
      const next=startPlan({modules},null,'plate' in base,cloning?[plasmid()]:undefined);
      if(cloning)next.kind='cloning';
      await show(cloning?'cloning':'plate' in next?'plate':'new',{initial:next});
      notify('已复用工作表和引用关系。请填写这次的对象和日期。');
      return;
    }
    case 'save':
    case 'publish':{
      if(!draft.title.trim())throw new Error('请填写计划名称。');
      if('plate' in draft&&!draft.plate.trim())throw new Error('请填写本次板号。');
      if(key==='publish'&&'plate' in draft&&!draft.subjects.length)throw new Error('请先选择本次安排的孔。');
      if(draft.subjects.some(s=>!s.name.trim()))throw new Error('请补齐对象名称或移除空行。');
      if(draft.items.some(i=>!i.title.trim()))throw new Error('请填写工作名称。');
      if(key==='publish'&&!await ask('确定本次原计划？','定稿后保留这份安排。执行时可以单独改期、填入读数和确认完成。','定稿并排期'))return;
      const id=draft.id;
      db=await request({action:key,op:crypto.randomUUID(),plan:draft,rev:draft.revision??0});
      await show((key==='publish'?'plan/':'edit/')+id,{force:true});
      notify(key==='publish'?'已定稿。可从今日工作进入对应的工作表。':'草稿已保存在本机试用库。');
      return;
    }
    case 'apply':{
      const p=plan(),batch=edits();
      if(!batch.length)return;
      db=await request({action:'apply',op:crypto.randomUUID(),id:p.id,rev:p.revision,edits:batch});
      await show(route,{force:true});
      notify('本次变更已保存。');return;
    }
    case 'open-day':
      return show('execute/'+plan().id+'/'+b.closest('[data-item]').dataset.item,{date:b.dataset.date});
    case 'next':
    case 'previous':
    case 'now':{
      const target=new Date(day+'T00:00:00Z');
      target.setUTCDate(target.getUTCDate()+(key==='next'?1:-1));
      return show(route.split('/').slice(0,2).join('/'),{date:key==='now'?db.today:target.toISOString().slice(0,10)});
    }
    case 'stage':
      review=await request({action:'stage',day,reason:$('#reason')?.value||''});
      main.innerHTML=view.brief(db,day,review);
      return;
    case 'cancel-stage':return show('brief');
    case 'approve':
      if(!review.draft)throw new Error('请先预览英文记录。');
      db=await request({action:'approve',draft:review.draft,confirmation:review.confirmation});
      await show('archive');
      notify('已保存到本机试用库，原工作表仍可回查。');return;
    case 'wb-load-sample':
      if(dirty&&!await ask('载入虚构多构建体示例？','将替换尚未保存的草稿输入。','载入示例'))return;
      wbState={plan:sampleModularPlan(day),mode:'draft',focus:null};
      redrawWorkbench();mark(true);
      notify('已载入多构建体 Cloning 示例（含共享模板、共享载体、模拟胶图与 Gibson 联动）。');
      return;
    case 'wb-save':
    case 'wb-publish':
    case 'wb-update':{
      const p=wbState.plan;
      if(!p.title.trim())throw new Error('请填写计划名称。');
      if(key==='wb-publish'&&!await ask('定稿并进入台前执行？','定稿会冻结原计划快照，后续在现场填写实测浓度、调整体积或改期都会保留对照。','定稿并执行'))return;
      const apiAction=key==='wb-save'?'save':key==='wb-publish'?'publish':'workbench_update';
      const id=p.id;
      db=await request({action:apiAction,op:crypto.randomUUID(),plan:p,rev:p.revision??0});
      const dest=key==='wb-save'?'edit/'+id:'execute/'+id+(wbState.focus?'/'+wbState.focus:'');
      await show(dest,{force:true});
      notify(key==='wb-publish'?'计划已定稿，已进入台前执行视图。':key==='wb-update'?'现场记录与实测数据已保存。':'模块化草稿已保存。');
      return;
    }
    case 'wb-add-construct':{
      const p=wbState.plan;
      const n=p.objects.constructs.length+1;
      p.objects.constructs.push({
        id:uid('CT'),name:`Construct_${n}`,designId:uid('DS').toUpperCase(),designLabel:'v1',designFile:'',
        backboneId:p.objects.backbones[0]?.id||'',fragmentIds:p.objects.fragments[0]?[p.objects.fragments[0].id]:[],
        assemblyMethod:'gibson',antibiotic:'Ampicillin',needsMidiprep:false,
        seqStatus:'not_sent',confirmedCandidate:'',benchlingId:'',sufficientForUse:false,
      });
      redrawWorkbench();mark(true);return;
    }
    case 'wb-del-construct':
      wbState.plan.objects.constructs=wbState.plan.objects.constructs.filter(c=>c.id!==b.dataset.id);
      redrawWorkbench();mark(true);return;
    case 'wb-add-backbone':{
      const p=wbState.plan;
      p.objects.backbones.push({
        id:uid('BB'),name:`pVEC-${p.objects.backbones.length+1}`,sourceType:'digest',lengthBp:8000,totalPlasmidBp:0,
        stockConc:2000,targetInputNg:2000,enzymes:['EcoRI-HF','AgeI-HF'],buffer:'rCutSmart (10X)',
        reactionVol:50,enzymeVol:1.0,incubateTemp:'37°C',incubateTime:'1 h',
      });
      redrawWorkbench();mark(true);return;
    }
    case 'wb-del-backbone':{
      const bid=b.dataset.id;
      wbState.plan.objects.backbones=wbState.plan.objects.backbones.filter(x=>x.id!==bid);
      for(const c of wbState.plan.objects.constructs)if(c.backboneId===bid)c.backboneId='';
      redrawWorkbench();mark(true);return;
    }
    case 'wb-add-fragment':{
      const p=wbState.plan;
      const n=p.objects.fragments.length+1;
      const f={
        id:uid('FR'),name:`Fragment_${n}`,lengthBp:800,templateName:p.objects.fragments[0]?.templateName||'pT-01',
        templateConc:500,templateInputNg:500,primerF:'',primerR:'',annealingTemps:[54,58],highGC:false,
      };
      p.objects.fragments.push(f);
      if(p.objects.constructs[0])p.objects.constructs[0].fragmentIds.push(f.id);
      redrawWorkbench();mark(true);return;
    }
    case 'wb-del-fragment':{
      const fid=b.dataset.id;
      wbState.plan.objects.fragments=wbState.plan.objects.fragments.filter(x=>x.id!==fid);
      for(const c of wbState.plan.objects.constructs)c.fragmentIds=c.fragmentIds.filter(x=>x!==fid);
      redrawWorkbench();mark(true);return;
    }
    case 'wb-obj-tab':
      wbState.objTab=b.dataset.tab;
      redrawWorkbench();return;
    case 'wb-toggle-fold':{
      wbState.collapsed=wbState.collapsed||new Set();
      const mid=b.dataset.mod;
      if(wbState.collapsed.has(mid))wbState.collapsed.delete(mid);
      else wbState.collapsed.add(mid);
      redrawWorkbench();return;
    }
    case 'wb-toggle-cut':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      if(m){
        const itemId=b.dataset.item, temp=b.dataset.temp;
        m.exec.concentrations=m.exec.concentrations||{};
        const cur={conc:'',a260_280:'',a260_230:'',cutFrom:'',day,...(m.exec.concentrations[itemId]||{})};
        const list=String(cur.cutFrom||'').split(/[,+/;\s]+/).map(s=>s.replace('°C','').trim()).filter(Boolean);
        const next=list.includes(temp)?list.filter(x=>x!==temp):[...list,temp].sort((a,b)=>Number(a)-Number(b));
        cur.cutFrom=next.map(t=>t+'°C').join('+');
        cur.day=day;
        m.exec.concentrations[itemId]=cur;
        redrawWorkbench();mark(true);
      }
      return;
    }
    case 'wb-pick-seq-cand':{
      const c=wbState.plan.objects.constructs.find(x=>x.id===b.dataset.ct);
      if(c){
        c.confirmedCandidate=c.confirmedCandidate===b.dataset.label?'':b.dataset.label;
        redrawWorkbench();mark(true);
      }
      return;
    }
    case 'wb-set-anchor':
      wbState.insertAfter=b.dataset.anchor;
      redrawWorkbench();return;
    case 'wb-rail-del':{
      const mid=b.dataset.mod;
      if(wbState.plan.modules.length<=1)throw new Error('至少保留一个实验模块。');
      wbState.plan.modules=wbState.plan.modules.filter(m=>m.id!==mid);
      if(wbState.insertAfter===mid)wbState.insertAfter=null;
      redrawWorkbench();mark(true);return;
    }
    case 'wb-brick-add':{
      const list=wbState.plan.modules;
      const anchor=wbState.insertAfter??(list.length?list[list.length-1].id:'__TOP__');
      const idx=anchor==='__TOP__'?-1:list.findIndex(x=>x.id===anchor);
      const afterMini=idx>=0&&list.slice(0,idx+1).some(x=>x.type==='miniprep');
      const defaultDay=idx>=0?list[idx].day:day;
      const m=makeContextModule(b.dataset.btype,defaultDay,{afterMiniprep:afterMini});
      list.splice(idx+1,0,m);
      wbState.insertAfter=m.id; // Keep advancing anchor so user can click multiple bricks smoothly!
      redrawWorkbench();mark(true);
      notify(`已插入「${m.title}」，可继续点选下一个模块。`);
      return;
    }
    case 'wb-insert-diag-pair':{
      const list=wbState.plan.modules;
      const anchor=wbState.insertAfter??(list.length?list[list.length-1].id:'__TOP__');
      const idx=anchor==='__TOP__'?-1:list.findIndex(x=>x.id===anchor);
      const defaultDay=idx>=0?list[idx].day:day;
      const dig=makePaletteModule('diagnostic_digest',defaultDay);
      const gel=makePaletteModule('diagnostic_gel',defaultDay);
      list.splice(idx+1,0,dig,gel);
      wbState.insertAfter=gel.id;
      redrawWorkbench();mark(true);
      $(`#mod-${dig.id}`)?.scrollIntoView({behavior:'smooth',block:'start'});
      notify('已一次性插入「诊断酶切验证 + 鉴定电泳与模拟胶图」。');
      return;
    }
    case 'wb-switch-purpose':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      const next=b.dataset.purpose;
      if(m&&m.config.purpose!==next){
        m.config.purpose=next;
        if(m.type==='digestion'&&next==='diagnostic'){
          if(!m.config.diagnosticEnzymes?.length)m.config.diagnosticEnzymes=['EcoRI-HF','BamHI-HF'];
          if(m.config.reactionVol===50)m.config.reactionVol=10;
          if(m.config.targetInputNg===2000)m.config.targetInputNg=300;
          if(m.config.enzymeVol===1)m.config.enzymeVol=0.3;
          m.config.expectedBands=m.config.expectedBands||{};
        }
        redrawWorkbench();mark(true);
      }
      return;
    }
    case 'wb-add-mod':{
      const t=$('#wb-add-mod-type').value;
      const m=makeModule(t,day);
      wbState.plan.modules.push(m);
      redrawWorkbench();mark(true);
      $(`#mod-${m.id}`)?.scrollIntoView({block:'start'});
      return;
    }
    case 'wb-mod-up':
    case 'wb-mod-down':{
      const mid=b.closest('[data-wb-mod]').dataset.wbMod;
      const list=wbState.plan.modules;
      const idx=list.findIndex(m=>m.id===mid);
      const next=idx+(key==='wb-mod-up'?-1:1);
      if(next>=0&&next<list.length)[list[idx],list[next]]=[list[next],list[idx]];
      redrawWorkbench();mark(true);return;
    }
    case 'wb-mod-del':{
      const mid=b.closest('[data-wb-mod]').dataset.wbMod;
      if(wbState.plan.modules.length<=1)throw new Error('至少保留一个实验模块。');
      wbState.plan.modules=wbState.plan.modules.filter(m=>m.id!==mid);
      redrawWorkbench();mark(true);return;
    }
    case 'wb-batch-apply':{
      const boxes=[...document.querySelectorAll('[data-wb-batch]:checked')];
      const when=$('#wb-batch-day').value||null;
      if(!boxes.length)throw new Error('请先勾选要排期的模块。');
      for(const box of boxes){
        const m=wbState.plan.modules.find(x=>x.id===box.dataset.wbBatch);
        if(m)m.day=when;
        box.checked=false;
      }
      redrawWorkbench();mark(true);return;
    }
    case 'wb-tc-edit-toggle':{
      wbState.openTcEditors=wbState.openTcEditors||new Set();
      const k=b.dataset.tckey;
      if(wbState.openTcEditors.has(k))wbState.openTcEditors.delete(k);
      else wbState.openTcEditors.add(k);
      redrawWorkbench();return;
    }
    case 'wb-tc-pick-preset':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      if(m){
        m.config.fragmentOverrides=m.config.fragmentOverrides||{};
        for(const fid of b.dataset.fids.split(',')){
          const prev=m.config.fragmentOverrides[fid]||{};
          m.config.fragmentOverrides[fid]=prev.extSec!=null?{presetId:b.dataset.pid,extSec:prev.extSec}:{presetId:b.dataset.pid};
        }
        redrawWorkbench();mark(true);
      }
      return;
    }
    case 'wb-tc-reset':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      if(m&&m.config.fragmentOverrides){
        for(const fid of b.dataset.fids.split(','))delete m.config.fragmentOverrides[fid];
        redrawWorkbench();mark(true);
        notify('已恢复本机片段的默认热循环预设与自动延伸时间。');
      }
      return;
    }
    case 'wb-scale-vector':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      if(m){
        m.config.perConstruct=m.config.perConstruct||{};
        m.config.perConstruct[b.dataset.ct]={
          ...(m.config.perConstruct[b.dataset.ct]||{}),
          vectorNg:Number(b.dataset.ng),
        };
        redrawWorkbench();mark(true);
        notify(`已按比例将载体投入量调整为 ${b.dataset.ng} ng，以维持原定总体系。`);
      }
      return;
    }
    case 'wb-add-cand':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      const cid=b.dataset.ct;
      if(m){
        m.exec.candidates=m.exec.candidates||{};
        const rows=m.exec.candidates[cid]=m.exec.candidates[cid]||[];
        const maxN=rows.reduce((n,r)=>Math.max(n,Number(String(r.id).replace(/\D/g,''))||0),0);
        const idx=maxN+1;
        rows.push({id:'C'+idx,label:'C-'+idx,conc:'',screenOk:false,sentSeq:false,day});
        redrawWorkbench();mark(true);
      }
      return;
    }
    case 'wb-del-cand':{
      const m=wbState.plan.modules.find(x=>x.id===b.dataset.mod);
      const cid=b.dataset.ct, rid=b.dataset.cid;
      if(m&&m.exec.candidates?.[cid]){
        const target=m.exec.candidates[cid].find(r=>r.id===rid);
        const ct=wbState.plan.objects.constructs.find(x=>x.id===cid);
        if(target&&ct&&ct.confirmedCandidate&&ct.confirmedCandidate===(target.label||target.id)){
          if(!await ask('移除已选为最终确认的候选？',`「${target.label||target.id}」已在测序模块中选为最终确认候选，移除不会自动清空测序文字，请随后核对。`,'仍要移除'))return;
        }
        m.exec.candidates[cid]=m.exec.candidates[cid].filter(r=>r.id!==rid);
        // Clean up any diagnostic digest / screening gel references to this removed candidate
        const key=`${cid}:${rid}`;
        for(const other of wbState.plan.modules){
          if(other.exec?.overrides)delete other.exec.overrides[key];
          if(other.exec?.done)delete other.exec.done[key];
          if(other.exec?.observations)delete other.exec.observations[key];
        }
        redrawWorkbench();mark(true);
      }
      return;
    }
    default:editAction(key,b);
  }
}

async function run(task) {
  if(locked)return;
  locked=true;
  notify('');
  try{
    await task();
  }catch(error){
    notify(error.message==='Failed to fetch'?'无法连接本地服务。请检查启动窗口，当前输入仍保留。':error.message,true);
  }finally{locked=false;}
}

function updateWorkbench(target,isChange) {
  if(!wbState)return false;
  const p=wbState.plan;
  const modId=target.closest('[data-wb-mod]')?.dataset.wbMod;
  const mod=modId?p.modules.find(m=>m.id===modId):null;
  let needsRedraw=isChange;
  let selector=null;
  const selPos=target.selectionStart??null;

  if('wbTitle' in target.dataset){
    p.title=target.value;needsRedraw=false;
  } else if('wbMtitle' in target.dataset && mod){
    mod.title=target.value;needsRedraw=isChange;
  } else if('wbRailDay' in target.dataset){
    const m=p.modules.find(x=>x.id===target.dataset.wbRailDay);
    if(m){m.day=target.value||null;needsRedraw=true;}
  } else if('wbMday' in target.dataset && mod){
    mod.day=target.value||null;needsRedraw=true;
  } else if('wbC' in target.dataset){
    const cid=target.closest('[data-wb-construct]')?.dataset.wbConstruct;
    const c=p.objects.constructs.find(x=>x.id===cid);
    const f=target.dataset.wbC;
    if(c){
      c[f]=target.type==='checkbox'?target.checked:target.value;
      needsRedraw=isChange||target.type==='checkbox'||target.tagName==='SELECT';
    }
  } else if('wbCfrag' in target.dataset){
    const cid=target.closest('[data-wb-construct]')?.dataset.wbConstruct;
    const c=p.objects.constructs.find(x=>x.id===cid);
    const fid=target.dataset.wbCfrag;
    if(c){
      if(target.checked){if(!c.fragmentIds.includes(fid))c.fragmentIds.push(fid);}
      else c.fragmentIds=c.fragmentIds.filter(x=>x!==fid);
      needsRedraw=true;
    }
  } else if('wbB' in target.dataset){
    const bid=target.closest('[data-wb-backbone]')?.dataset.wbBackbone;
    const b=p.objects.backbones.find(x=>x.id===bid);
    const f=target.dataset.wbB;
    if(b){
      if(f==='enzymes')b.enzymes=target.value.split(/[,;+/]+/).map(s=>s.trim()).filter(Boolean);
      else if(f==='annealingTemps')b.annealingTemps=parseTemps(target.value);
      else if(f==='highGC')b.highGC=target.checked;
      else if(['lengthBp','totalPlasmidBp','stockConc','targetInputNg','reactionVol'].includes(f))b[f]=Number(target.value)||0;
      else b[f]=target.value;
      needsRedraw=isChange||target.tagName==='SELECT'||target.type==='checkbox';
    }
  } else if('wbF' in target.dataset){
    const fid=target.closest('[data-wb-fragment]')?.dataset.wbFragment;
    const fr=p.objects.fragments.find(x=>x.id===fid);
    const f=target.dataset.wbF;
    if(fr){
      if(f==='annealingTemps')fr.annealingTemps=parseTemps(target.value);
      else if(f==='highGC')fr.highGC=target.checked;
      else if(['lengthBp','templateConc','templateInputNg'].includes(f))fr[f]=Number(target.value)||0;
      else fr[f]=target.value;
      needsRedraw=isChange||target.type==='checkbox';
    }
  } else if('wbMcfg' in target.dataset && mod){
    const f=target.dataset.wbMcfg;
    if(f==='diagnosticEnzymes'){
      mod.config[f]=target.value.split(/[,;+/]+/).map(s=>s.trim()).filter(Boolean);
    } else {
      mod.config[f]=target.type==='checkbox'?target.checked:
        ['reactionVol','excessPct','extRateSecPerKb','groupThresholdSec','gelPct','dnaVolUl','targetInputNg','enzymeVol'].includes(f)?(Number(target.value)||0):target.value;
    }
    needsRedraw=isChange||target.type==='checkbox'||target.tagName==='SELECT';
  } else if('wbExpBands' in target.dataset && mod){
    const cid=target.dataset.wbExpBands;
    mod.config.expectedBands=mod.config.expectedBands||{};
    mod.config.expectedBands[cid]=parseBands(target.value);
    needsRedraw=isChange;
  } else if('wbGelObs' in target.dataset && mod){
    mod.exec.observations=mod.exec.observations||{};
    if(target.value.trim())mod.exec.observations[target.dataset.wbGelObs]=target.value.trim();
    else delete mod.exec.observations[target.dataset.wbGelObs];
    needsRedraw=false;
  } else if('wbDiagCand' in target.dataset){
    const [miniId,cid,rid,field]=target.dataset.wbDiagCand.split(':');
    const mini=p.modules.find(x=>x.id===miniId);
    const row=(mini?.exec?.candidates?.[cid]||[]).find(r=>r.id===rid);
    if(row){
      row[field]=target.checked;
      row.day=day;
    }
    needsRedraw=true;
  } else if('wbTcBlk' in target.dataset && mod){
    const [fidsRaw,field]=target.dataset.wbTcBlk.split(':');
    const val=Number(target.value);
    if(Number.isFinite(val)){
      mod.config.fragmentOverrides=mod.config.fragmentOverrides||{};
      for(const fid of fidsRaw.split(',')){
        mod.config.fragmentOverrides[fid]={...(mod.config.fragmentOverrides[fid]||{}),[field]:val};
      }
    }
    needsRedraw=isChange;
  } else if('wbTcBlkPreset' in target.dataset && mod){
    const fidsRaw=target.dataset.wbTcBlkPreset;
    mod.config.fragmentOverrides=mod.config.fragmentOverrides||{};
    for(const fid of fidsRaw.split(',')){
      const prev=mod.config.fragmentOverrides[fid]||{};
      mod.config.fragmentOverrides[fid]=prev.extSec!=null?{presetId:target.value,extSec:prev.extSec}:{presetId:target.value};
    }
    needsRedraw=true;
  } else if('wbTcPreset' in target.dataset && mod){
    const fid=target.dataset.wbTcPreset;
    mod.config.fragmentOverrides=mod.config.fragmentOverrides||{};
    mod.config.fragmentOverrides[fid]={...(mod.config.fragmentOverrides[fid]||{}),presetId:target.value};
    needsRedraw=true;
  } else if('wbTcExt' in target.dataset && mod){
    const fid=target.dataset.wbTcExt;
    mod.config.fragmentOverrides=mod.config.fragmentOverrides||{};
    const cur={...(mod.config.fragmentOverrides[fid]||{})};
    if(target.value.trim())cur.extSec=Number(target.value)||10;
    else delete cur.extSec;
    mod.config.fragmentOverrides[fid]=cur;
    needsRedraw=isChange;
  } else if('wbDiagCt' in target.dataset && mod){
    const cid=target.dataset.wbDiagCt;
    const allIds=p.objects.constructs.map(x=>x.id);
    const cur=new Set(mod.config.constructIds?.length?mod.config.constructIds:allIds);
    if(target.checked)cur.add(cid);
    else cur.delete(cid);
    mod.config.constructIds=cur.size===allIds.length?[]:[...cur];
    needsRedraw=true;
  } else if('wbAsmCtMethod' in target.dataset){
    const c=p.objects.constructs.find(x=>x.id===target.dataset.wbAsmCtMethod);
    if(c)c.assemblyMethod=target.value;
    needsRedraw=true;
  } else if('wbAsmCt' in target.dataset && mod){
    const [cid,field]=target.dataset.wbAsmCt.split(':');
    mod.config.perConstruct=mod.config.perConstruct||{};
    mod.config.perConstruct[cid]={...(mod.config.perConstruct[cid]||{}),[field]:Number(target.value)||0};
    needsRedraw=isChange;
  } else if('wbAsmDef' in target.dataset && mod){
    const [section,field]=target.dataset.wbAsmDef.split(':');
    mod.config[section][field]=Number(target.value)||0;
    needsRedraw=isChange;
  } else if('wbConc' in target.dataset && mod){
    const [itemId,field]=target.dataset.wbConc.split(':');
    mod.exec.concentrations=mod.exec.concentrations||{};
    const cur={conc:'',a260_280:'',a260_230:'',cutFrom:'',day,...(mod.exec.concentrations[itemId]||{})};
    cur[field]=target.value;
    cur.day=day;
    mod.exec.concentrations[itemId]=cur;
    needsRedraw=true;
    selector=`[data-wb-mod="${mod.id}"] [data-wb-conc="${target.dataset.wbConc}"]`;
  } else if('wbOv' in target.dataset && mod){
    mod.exec.overrides=mod.exec.overrides||{};
    if(target.value.trim())mod.exec.overrides[target.dataset.wbOv]=target.value.trim();
    else delete mod.exec.overrides[target.dataset.wbOv];
    target.classList.toggle('overridden',!!target.value.trim());
    needsRedraw=isChange&&mod.type==='assembly';
  } else if('wbDone' in target.dataset && mod){
    mod.exec.done=mod.exec.done||{};
    if(target.checked)mod.exec.done[target.dataset.wbDone]=day;
    else delete mod.exec.done[target.dataset.wbDone];
    needsRedraw=true;
  } else if('wbCand' in target.dataset && mod){
    const [cid,rid,field]=target.dataset.wbCand.split(':');
    const row=(mod.exec.candidates?.[cid]||[]).find(r=>r.id===rid);
    if(row){
      row[field]=target.type==='checkbox'?target.checked:target.value;
      row.day=day;
    }
    needsRedraw=isChange||target.type==='checkbox';
  } else if('wbMidi' in target.dataset && mod){
    const cid=target.dataset.wbMidi;
    mod.exec.concentrations=mod.exec.concentrations||{};
    mod.exec.concentrations[cid]={conc:target.value,day};
    needsRedraw=false;
  } else {
    return false;
  }
  if(needsRedraw)redrawWorkbench(selector,selPos);
  mark(true);
  return true;
}

let dragPayload=null;
document.addEventListener('dragstart',e=>{
  if(!wbState||wbState.mode==='original')return;
  const row=e.target.closest('[data-rail-mod]');
  const brick=e.target.closest('[data-btype]');
  if(row){
    dragPayload={kind:'move',modId:row.dataset.railMod};
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain',row.dataset.railMod);
    row.classList.add('dragging');
  } else if(brick){
    dragPayload={kind:'add',type:brick.dataset.btype};
    e.dataTransfer.effectAllowed='copy';
    e.dataTransfer.setData('text/plain',brick.dataset.btype);
  }
});
document.addEventListener('dragover',e=>{
  if(!dragPayload||!wbState)return;
  const gap=e.target.closest('[data-rail-gap]');
  const row=e.target.closest('[data-rail-mod]');
  if(!gap&&!row)return;
  e.preventDefault();
  for(const el of document.querySelectorAll('.drop-hot'))el.classList.remove('drop-hot');
  (gap||row).classList.add('drop-hot');
});
document.addEventListener('dragleave',e=>{
  const target=e.target.closest('[data-rail-gap],[data-rail-mod]');
  if(target&&!target.contains(e.relatedTarget))target.classList.remove('drop-hot');
});
document.addEventListener('drop',e=>{
  if(!dragPayload||!wbState)return;
  const gap=e.target.closest('[data-rail-gap]');
  const row=e.target.closest('[data-rail-mod]');
  if(!gap&&!row)return;
  e.preventDefault();
  for(const el of document.querySelectorAll('.drop-hot,.dragging'))el.classList.remove('drop-hot','dragging');
  const list=wbState.plan.modules;
  const afterKey=gap?gap.dataset.railGap:row.dataset.railMod;
  if(dragPayload.kind==='move'){
    const from=list.findIndex(x=>x.id===dragPayload.modId);
    if(from<0){dragPayload=null;return;}
    const [moved]=list.splice(from,1);
    const to=afterKey==='__TOP__'?0:list.findIndex(x=>x.id===afterKey)+1;
    list.splice(to>=0?to:list.length,0,moved);
    wbState.insertAfter=moved.id;
    redrawWorkbench();mark(true);
    notify(`已调整「${moved.title}」顺序。`);
  } else if(dragPayload.kind==='add'){
    const idx=afterKey==='__TOP__'?-1:list.findIndex(x=>x.id===afterKey);
    const afterMini=idx>=0&&list.slice(0,idx+1).some(x=>x.type==='miniprep');
    const defaultDay=idx>=0?list[idx].day:day;
    const m=makeContextModule(dragPayload.type,defaultDay,{afterMiniprep:afterMini});
    list.splice(idx+1,0,m);
    wbState.insertAfter=m.id;
    redrawWorkbench();mark(true);
    notify(`已拖入模块：${m.title}`);
  }
  dragPayload=null;
});
document.addEventListener('dragend',()=>{
  dragPayload=null;
  for(const el of document.querySelectorAll('.drop-hot,.dragging'))el.classList.remove('drop-hot','dragging');
});

document.addEventListener('click',e=>{
  const jump=e.target.closest('[data-wb-jump]');
  if(jump){
    e.preventDefault();
    if(wbState&&jump.dataset.anchorMod){
      wbState.insertAfter=jump.dataset.anchorMod;
      redrawWorkbench();
    }
    $(`#${jump.dataset.wbJump}`)?.scrollIntoView({behavior:'smooth',block:'start'});
    return;
  }
  const b=e.target.closest('[data-act],[data-go]');
  if(b)run(()=>action(b));
});
document.addEventListener('input',e=>{
  if(wbState&&updateWorkbench(e.target,false))return;
  const key=e.target.dataset.field;
  if(!key||e.target.type==='date')return;
  if(draft)changeDraft(e.target,key);
  else {
    const sheet=e.target.closest('.sheet');
    if(key==='done'&&plan().plate){
      const selected=[...sheet.querySelectorAll('[data-field=done]')];
      const well=plan().subjects.find(s=>s.id===e.target.closest('[data-sub]').dataset.sub).well;
      const button=sheet.querySelector(`[data-well="${well}"]`);
      const on=e.target.checked;
      button.setAttribute('aria-pressed',String(on));
      button.classList.toggle('done',on);button.classList.toggle('chosen',!on);
      button.title=well+(on?' · 已确认':' · 待确认');
      button.textContent=on?'✓':'';
      sheet.querySelector('.plate-key strong').textContent=selected.filter(x=>x.checked).length+' / '+selected.length+' 孔已确认';
    }
    if(key==='value'){
      const id=sheet.dataset.item, subject=e.target.closest('[data-sub]').dataset.sub;
      const item=plan().items.find(i=>i.id===id);
      const source=item.rows.find(r=>r.subject===subject);
      refreshReadings(sheet,item,item.unit,source,day);
    }
    mark(edits().length>0);
  }
});
document.addEventListener('change',e=>{
  if(wbState&&updateWorkbench(e.target,true))return;
  if(e.target.id==='cloning-protocol'){
    const template=db.protocols.find(t=>t.id+'/'+t.version===e.target.value);
    picking=template?{template,selected:new Set(draft.items.length?[]:template.modules.map(m=>m.id))}:null;
    $('#module-choices').innerHTML=picking?moduleChoices(picking,draft.items.length):'';
    return;
  }
  if(e.target.dataset.pick){
    const id=e.target.dataset.pick;
    if(e.target.checked)picking.selected.add(id);
    else picking.selected.delete(id);
    $('#module-choices').innerHTML=moduleChoices(picking,draft.items.length);
    $(`[data-pick="${id}"]`).focus({preventScroll:true});
    return;
  }
  const key=e.target.dataset.field;
  if(!key||e.target.type!=='date')return;
  if(key==='day'){
    const target=e.target.value;
    e.target.value=day;
    if(target)run(()=>show(route.split('/').slice(0,2).join('/'),{date:target}));
  }else if(draft)changeDraft(e.target,key);
  else mark(edits().length>0);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter' && e.target.dataset.field==='value'){
    e.preventDefault();
    const fields=[...main.querySelectorAll('[data-field=value]:enabled')];
    (fields[fields.indexOf(e.target)+1]||$('[data-act=apply]')).focus();
  }
});
window.addEventListener('beforeunload',e=>{
  if(dirty){e.preventDefault();e.returnValue=true;}
});

run(async()=>{
  readSession();
  db=await request();
  updateModeBadge();
  const [page,stamp]=location.hash.slice(1).split('?');
  const validDate=/^\d{4}-\d\d-\d\d$/.test(stamp)&&Number.isFinite(Date.parse(stamp));
  day=validDate?stamp:db.today;
  if(page==='cloning-example')await show('cloning',{initial:cloningDraft(true)});
  else if(page==='plate-example')await show('plate',{initial:newPlate(true)});
  else if(page==='example')await show('new',{initial:create(true)});
  else await show(page||(db.plans.length?'plans':'modular'));
});
