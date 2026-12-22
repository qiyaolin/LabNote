import {workbook} from './grid.js';

const $ = id => document.getElementById(id);
const h = text => String(text??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const initial = new URLSearchParams(location.hash.slice(1));
const auth = initial.get('key') || sessionStorage.getItem('labnote');
if (auth) sessionStorage.setItem('labnote',auth);
const target = initial.get('draft');
history.replaceState(null,'',location.pathname);

let catalog, current, choices, original, busy=false, dirty=false, example=false;
const grid=workbook(track,notify);
function mode(showGrid){
  if(!showGrid&&!grid.commit())return;
  $('workbook').hidden=!showGrid;
  document.querySelector('.workspace').hidden=showGrid;
  $('show-grid').setAttribute('aria-pressed',String(showGrid));
  $('show-details').setAttribute('aria-pressed',String(!showGrid));
}
$('show-grid').onclick=()=>mode(true);
$('show-details').onclick=()=>mode(false);
const empty = () => ({id:null,revision:0,questions:[],history:[],
  document:{title:'',text:'',references:[],template:null},templateSnapshot:null});

function notify(text) {
  $('notice').textContent=text;
  $('notice').hidden=!text;
}
async function api(body) {
  if(!auth)throw new Error('请从 Start-Private-Editor.cmd 打开私人库。');
  const response=await fetch('/api',{method:'POST',cache:'no-store',credentials:'omit',
    headers:{'Content-Type':'application/json','X-LabNote-Session':auth},body:JSON.stringify(body)});
  const result=await response.json();
  if(!response.ok){
    if(response.status===409)$('conflict').hidden=false;
    throw new Error(result.error);
  }
  return result;
}
async function run(job){
  if(busy)return;
  busy=true;
  $('fields').disabled=$('fields').inert=true;
  $('new').disabled=$('save').disabled=$('history').disabled=true;
  notify('');
  try{await job();}
  catch(error){notify(error instanceof TypeError?'无法连接本机服务。未保存的输入仍留在本页。':error.message);}
  finally{
    busy=false;
    $('fields').disabled=$('fields').inert=false;
    $('new').disabled=!catalog;
    if(current)track();
    else $('status').textContent='未打开草稿';
  }
}

function drafts(){
  $('count').textContent=catalog.drafts.length;
  $('drafts').innerHTML=catalog.drafts.map(d=>`<button type="button" data-draft="${h(d.id)}"
    ${d.id===current.id?'aria-current="page"':''}><b>${h(d.title)}</b>
    <small>${d.hasSheets?'工作簿':'草稿'} · ${h(d.date)} · 修订 ${d.revision}${d.staged?' · 已预览':''}</small></button>`).join('');
}
function addRef(ref={label:'',location:''}){
  $('references').insertAdjacentHTML('beforeend',`<div class="ref-row">
    <label>资料名称<input data-field="label" maxlength="200" placeholder="选填" value="${h(ref.label)}"></label>
    <label>文件位置或编号<input data-field="location" maxlength="2048" placeholder="保留原始位置" value="${h(ref.location)}"></label>
    <button type="button" data-remove aria-label="移除资料引用">移除</button></div>`);
}
function refRows(){
  return [...document.querySelectorAll('.ref-row')].map(row=>({
    label:row.querySelector('[data-field=label]').value.trim(),
    location:row.querySelector('[data-field=location]').value.trim()}));
}
function checkRefs(){
  const refs=refRows();
  const complete=refs.filter(r=>r.label && r.location).length;
  $('ref-count').textContent=complete+' / '+refs.length;
  $('coverage').max=refs.length||1;
  $('coverage').value=complete;
  $('missing').innerHTML=refs.length?refs.map((ref,i)=>{
    if(ref.label && ref.location)return '';
    return `<button type="button" data-missing="${i}">第 ${i+1} 项 · 补${ref.label?'位置':ref.location?'名称':'名称和位置'} ↗</button>`;
  }).join('')||'<p class="hint">字段已齐全，未核验原文件。</p>':'<p class="hint">尚未添加资料。</p>';
}

const refKey=ref=>!ref?'':ref.id+('version' in ref?'/v'+ref.version:'/r'+ref.revision);
const version=ref=>'version' in ref?'正式 v'+ref.version:'草稿修订 '+ref.revision;
function selectTemplate(ref,snapshot){
  choices=new Map();
  const select=$('template');
  select.replaceChildren(new Option('暂不关联',''));
  function add(source,reference,retained=false){
    const key=refKey(reference);
    const sameTitle=[...catalog.templates,...catalog.versions].some(t=>t.id!==reference.id&&t.title===source.title);
    const name=source.title+' · '+version(reference)+(sameTitle?' · '+reference.id:'');
    select.add(new Option(name+(retained?'（已保留）':''),key));
    choices.set(key,{ref:reference,snapshot:source});
  }
  for(const t of catalog.templates)add(t,{id:t.id,revision:t.revision});
  for(const v of catalog.versions)add(v,{id:v.id,version:v.version});
  const key=refKey(ref);
  if(ref&&!choices.has(key))add(snapshot,ref,true);
  else if(ref)choices.get(key).snapshot=snapshot;
  select.value=key;
  templateView();
}
function templateView(){
  const choice=choices.get($('template').value);
  if(!choice){$('snapshot').textContent='';return;}
  const {ref,snapshot}=choice;
  const newer=catalog.templates.some(t=>t.id===ref.id&&t.revision>ref.revision);
  const rows=snapshot.outline||[];
  $('snapshot').innerHTML=`<p class="hint">${h(ref.id)} · ${version(ref)}</p>
    ${newer?'<p class="stale">来源已有更新，本次保留所选修订。</p>':''}
    ${rows.length?`<details><summary>查看引用目录 · ${rows.length}</summary>
      ${rows.map(s=>`<article><b>${h(s.title)}</b><small>${h(s.scope)}</small><p>${h(s.description)}</p>
      ${s.protocol_id?`<small>${h(s.protocol_id)}</small>`:''}</article>`).join('')}</details>`:''}`;
}

function read(){
  return {title:$('title').value.trim(),text:$('body').value,
    references:refRows().filter(r=>r.label||r.location),
    ...(grid.data().length?{sheets:grid.data()}:{}),
    template:choices.get($('template').value)?.ref||null};
}
function fill(doc,snapshot,stay=false){
  grid.load(doc.sheets,stay);
  $('title').value=doc.title;
  $('body').value=doc.text;
  $('references').replaceChildren();
  doc.references.forEach(addRef);
  checkRefs();
  selectTemplate(doc.template,snapshot);
}
function track(){
  if(example){
    $('status').textContent='仅供试算 · 退出后清空';
    $('save').disabled=$('history').disabled=true;
    return;
  }
  dirty=grid.pending()||original!==JSON.stringify(read());
  $('status').textContent=dirty?'有未保存的改动':current.id?'已保存 · 修订 '+current.revision:'尚未保存';
  $('save').disabled=busy||!dirty;
  $('history').disabled=busy||!current.history.length;
}
function display(record,stay=false){
  example=false;
  $('example').textContent='跨表示例';
  $('title').readOnly=$('show-details').disabled=false;
  current=record;
  $('conflict').hidden=true;
  $('editor').hidden=false;
  $('state').textContent=current.staged?'已生成预览的草稿':'计算工作簿';
  fill(current.document,current.templateSnapshot,stay);
  if(!stay)mode(true);
  original=JSON.stringify(read());
  const questions=$('questions');
  questions.hidden=!current.questions.length;
  questions.innerHTML='<h2>待核对</h2>'+current.questions.map(q=>`<p>${h(q)}</p>`).join('');
  drafts();
  history.replaceState(null,'',record.id?'#draft='+record.id:location.pathname);
}
async function open(id){
  if(dirty&&!confirm('放弃本页尚未保存的修改？'))return;
  const data=id===null?catalog:await api({action:'list'});
  const next=id===undefined?(data.drafts.find(d=>d.hasSheets)?.id||null):id;
  const record=next?await api({action:'get',id:next}):empty();
  catalog=data;
  display(record);
  window.scrollTo(0,0);
}
async function save(asCopy=false){
  if(example||!grid.commit())return;
  if(!dirty&&!asCopy)return;
  const doc=read();
  if(!doc.title&&doc.sheets?.length)doc.title='Workbook '+(catalog.drafts.length+1);
  if(!doc.title||/[\r\n]/.test(doc.title))throw new Error('请填写单行标题。');
  if(current.staged&&!asCopy&&!confirm('保存本次修改将使旧的归档预览失效。继续保存？'))return;
  const record=await api({action:'save',id:asCopy?null:current.id,revision:asCopy?0:current.revision,document:doc});
  catalog.drafts=[{id:record.id,title:record.document.title,revision:record.revision,date:record.date,
    hasSheets:Boolean(record.document.sheets?.length)},
    ...catalog.drafts.filter(d=>d.id!==record.id)];
  display(record,true);
  notify(record.warning||'');
}
function showHistory(){
  $('revisions').innerHTML=current.history.map((v,i)=>{
    const doc=v.document;
    const at=new Date(v.at).toLocaleString('zh-CN',{hour12:false});
    return `<details><summary>${h(at)} · ${h(doc.title)}</summary>
      <pre>${h(doc.text)}</pre>
      ${doc.sheets?.length?`<p>工作表 · ${doc.sheets.map(s=>h(s.name)).join('、')}</p>`:''}
      ${doc.references.map(r=>`<p>${h(r.label)} · ${h(r.location)}</p>`).join('')}
      ${doc.template?`<p>${h(v.templateSnapshot.title)} · ${version(doc.template)}</p>`:''}
      <button type="button" data-restore="${i}">带回编辑区</button></details>`;
  }).reverse().join('');
  $('history-dialog').showModal();
}

$('editor').addEventListener('submit',event=>event.preventDefault());
$('editor').addEventListener('input',event=>{
  if(event.target.id==='formula')return;
  if(event.target.id==='template')templateView();
  if(event.target.closest('.ref-row'))checkRefs();
  track();
});
$('title').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$($('workbook').hidden?'body':'formula').focus();}});
$('new').onclick=()=>run(()=>open(null));
$('example').onclick=()=>{
  notify('');
  if(dirty){notify('请先保存当前改动，再打开独立示例。');return;}
  if(example){display(current);track();return;}
  example=true;
  $('drafts').querySelector('[aria-current]')?.removeAttribute('aria-current');
  $('state').textContent='独立示例';
  $('title').value='Budget · 跨表汇总';
  $('title').readOnly=$('show-details').disabled=true;
  $('example').textContent='退出示例';
  grid.showSample();
  track();
};
$('drafts').onclick=event=>{
  const button=event.target.closest('[data-draft]');
  if(button)run(()=>open(button.dataset.draft));
};
$('save').onclick=()=>run(()=>save());
$('reload').onclick=()=>run(()=>open(current.id));
$('copy').onclick=()=>run(()=>save(true));
$('add-ref').onclick=()=>{
  addRef();
  checkRefs();
  $('references').lastElementChild.querySelector('input').focus();
};
$('references').onclick=event=>{
  if(event.target.closest('[data-remove]')){
    event.target.closest('.ref-row').remove();
    checkRefs();
    track();
  }
};
$('missing').onclick=event=>{
  const button=event.target.closest('[data-missing]');
  if(button){
    const row=$('references').children[Number(button.dataset.missing)];
    [...row.querySelectorAll('input')].find(el=>!el.value.trim())?.focus();
  }
};
$('history').onclick=showHistory;
$('close').onclick=()=>$('history-dialog').close();
$('revisions').onclick=event=>{
  const button=event.target.closest('[data-restore]');
  if(!button || (dirty&&!confirm('用选中的历史内容替换尚未保存的输入？')))return;
  const prior=current.history[Number(button.dataset.restore)];
  fill(prior.document,prior.templateSnapshot);
  track();
  $('history-dialog').close();
};
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=true;}});
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){
    event.preventDefault();
    if(current&&dirty&&!$('history-dialog').open)run(()=>save());
  }
});
run(()=>open(target||undefined));
