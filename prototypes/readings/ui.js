const $ = sel => root.querySelector(sel);
const $$ = sel => Array.from(root.querySelectorAll(sel));
const paths = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  table: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1ZM3 9h18M3 14.5h18M10 9v11',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18',
  file:'M5 3q0-1 1-1h8l5 5v14q0 1-1 1H6q-1 0-1-1ZM13 2v6h6m-10 4h6m-6 4h5',
  folder:'M3 18V6q0-2 2-2h5l2 3h7q2 0 2 2v1M3 19l3-8h16l-3 9H4Z',
  save:'M4 3h12l5 5v12q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM8 3v6h8V3M7 21v-7h10v7',
  right:'m9 6 6 6-6 6', undo:'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12h-3',
  clock:'M3 12a9 9 0 1 0 2.7-6.4L3 8m0-5v5h5m4 0v5l3 2',
  shield:'M12 2 3.8 5v6c0 5 3.4 9 8.2 11 4.8-2 8.2-6 8.2-11V5ZM8 12l3 3 5-6',
  check:'m5 12 4.5 4.5L19 7',
  done:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0Zm-14 0 3 3 6-6',
  open:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  warn:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v6m0 3v.2',
  pen:'m4 16 12-12q2-2 4 0t0 4L8 20l-5 1Zm10-10 4 4',
  copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-1-1-1H5q-2 0-2 2v9q0 1 1 1h1',
  download:'M12 3v12m-5-5 5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4',
  arrow:'M4 12h16m-6-6 6 6-6 6'
};
function icon(name,size=16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}
$$('i[data-i]').forEach(i=>i.outerHTML=icon(i.dataset.i));
const labels = {c:'浓度 (ng/µL)',a:'A260/A280',b:'A260/A230'};
const sectionLabels = {entry:'NanoDrop 读数',draft:'NanoDrop 读数',history:'NanoDrop 读数',day:'工作台'};
const state = {page:'entry',group:'all',ratios:false};
let book = Readings.seed();
const groupFor = r=>r.name.split('-')[0];
const groups = ['all', ...new Set(book.rows.map(groupFor))];
const rowsOf = key=>key==='all'?book.rows:book.rows.filter(r=>groupFor(r)===key);
const find = id=>book.rows.find(r=>r.id===id);
const field = (id,k)=>$('input[data-id="'+id+'"][data-key="'+k+'"]');
const count = list=>list.filter(r=>r.c!=='').length;
const groupName = group=>group==='all'?'全部样本':group;
let cursor=book.rows.find(r=>!r.c).id;
let dirty=false, downloadRevision=-1, undoIndex=-1, publish=()=>{}, localAction=()=>{};
let local=false;

function tell(text=''){
  $('[data-notice]').hidden=!text;
  $('[data-notice]').textContent=text;
}
function warn(text=''){
  $('[data-error]').hidden=!text;
  $('[data-error]').textContent=text;
}
function rowView(row) {
  function box(k) {
    const label=labels[k];
    return `<label class="${k==='c'?'nr-conc':'nr-optional'}">
      <span>${label}</span>
      <input type="text" inputmode="decimal" enterkeyhint="next" spellcheck="false" autocomplete="off" autocapitalize="off"
       data-id="${row.id}" data-key="${k}" aria-label="${row.name} ${label}" value="${row[k]}" placeholder="—">
    </label>`;
  }
  return `<div class="nr-row" data-row="${row.id}">
    <button class="nr-ident" data-jump="${row.id}" aria-label="定位 ${row.name} 浓度">
      <span class="nr-sid">${row.id}</span><span>${row.name}</span>
    </button>
    ${box('c')}${box('a')}${box('b')}<span class="nr-status"></span>
  </div>`;
}
function renderInputs(){
  $('[data-rows]').innerHTML=book.rows.map(rowView).join('');
  $('.nr-groups').innerHTML=groups.map(g=>
    `<button data-group="${g}">${g==='all'?icon('grid'):'<span class="nr-ring"></span>'}<span>${groupName(g)}</span><span class="nr-group-n"></span></button>`
  ).join('');
  decorate();
}
function decorate(){
  root.querySelectorAll('button:not(.cursor-interaction)').forEach(el=>el.classList.add('cursor-interaction'));
}
function chooseRow(id){
  cursor=id;
  $$('[data-row]').forEach(tr=>tr.classList.toggle('is-current',tr.dataset.row===id));
}
function progress(){
  const total=count(book.rows), remaining=book.rows.length-total;
  $('[data-count]').textContent=total+' / '+book.rows.length;
  $('.nr-track span').style.width=(total/book.rows.length*100)+'%';
  $('.nr-track').setAttribute('aria-valuenow',total);
  for(const button of $$('[data-group]')){
    const key=button.dataset.group, rows=rowsOf(key), n=count(rows);
    button.setAttribute('aria-pressed',key===state.group);
    button.setAttribute('aria-label',groupName(key)+' · 已录 '+n+' / '+rows.length);
    button.querySelector('.nr-group-n').textContent=n+'/'+rows.length;
    const ring=button.querySelector('.nr-ring');
    if(ring){
      ring.className='nr-ring'+(n===rows.length?' done':n?' part':'');
      ring.innerHTML=n===rows.length?icon('check',13):'';
    }
  }
  for(const tr of $$('[data-row]')){
    const r=find(tr.dataset.row);
    const invalid=tr.querySelector('input[aria-invalid=true]');
    const tag=tr.querySelector('.nr-status');
    tag.className='nr-status'+(invalid?' is-invalid':r.c?' is-entered':'');
    tag.innerHTML=invalid?icon('warn')+'核对':r.c?icon('done')+'已录入':icon('open')+'待录入';
    tr.hidden=state.group!=='all'&&groupFor(r)!==state.group;
  }
  $('[data-action=next] span').textContent=remaining?'继续录入':'查看英文草稿';
  $('[data-action=undo]').disabled=undoIndex<0;
  if(local) $('[data-savehint]').textContent=downloadRevision===book.log.length?
    '已请求下载 · 请在离开前核对本机副本':
    dirty?'有未保存的修改 · 请在离开前保存副本':'离线示例 · 副本保存在本机，不写入正式库';
}
function viewEntry(){
  const visible=rowsOf(state.group);
  if(!visible.some(r=>r.id===cursor)) cursor=(visible.find(r=>!r.c)||visible[0]).id;
  $('[data-which]').textContent=groupName(state.group);
  $('[data-size]').textContent=visible.length+' 份';
  $('#nr-raw').toggleAttribute('data-expanded',state.ratios);
  const toggle=$('[data-action=ratios]');
  toggle.setAttribute('aria-expanded',state.ratios);
  toggle.setAttribute('aria-pressed',state.ratios);
  chooseRow(cursor);
}
function viewDraft(){
  const left=book.rows.filter(r=>!r.c);
  $('[data-missing]').textContent=left.length?
    '浓度待录入 · '+left.map(r=>r.name).join('、'):'6 份样本均已录入浓度';
  $('[data-draft]').textContent=Readings.draft(book);
}
function viewHistory(){
  const title={c:'Concentration (ng/µL)',a:labels.a,b:labels.b};
  const now=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
  $('[data-history]').innerHTML=book.log.length?book.log.slice().reverse().map(event=>{
    const r=find(event.id);
    return `<div class="nr-changes">
      <div><strong>${r.name}</strong> · ${title[event.key]}<small class="nr-detail">${r.id} · ${now.format(new Date(event.time))}</small></div>
      <div class="nr-change-pair"><span>${event.before||'空白'}</span>${icon('arrow')}<strong>${event.after||'空白'}</strong></div></div>`;
  }).join(''):'<p class="nr-empty">还没有修改。更改读数后，可在这里核对前后值。</p>';
}
function viewDay(){
  $('[data-dayline]').textContent='已录入浓度 '+count(book.rows)+' / '+book.rows.length+' 份';
  $('[data-overrows]').innerHTML=groups.slice(1).map(g=>{
    const rows=rowsOf(g),n=count(rows),pending=rows.filter(r=>!r.c);
    return `<button class="nr-nextday" data-target="${g}">
      <strong>${g}</strong><span>${n}/${rows.length}</span>
      <span>${pending.length?'待录入 '+pending.map(r=>r.name).join('、'):'浓度已录齐'}</span>${icon('right')}</button>`;
  }).join('');
  decorate();
}
function draw(){
  const atDay=state.page==='day';
  $('.nr-pages').hidden=atDay;
  $('.nr-code').hidden=atDay;
  $('.nr-here').hidden=atDay;
  $('h1').textContent=sectionLabels[state.page];
  $('.nr-list').hidden=state.page!=='entry';
  $('.nr-grid').classList.toggle('nr-one',state.page!=='entry');
  for(const section of $$('[data-section]'))section.hidden=section.dataset.section!==state.page;
  for(const btn of $$('.nr-pages button'))btn.setAttribute('aria-pressed',btn.dataset.action===state.page);
  progress();
  ({entry:viewEntry,history:viewHistory,draft:viewDraft,day:viewDay})[state.page]();
}
function go(page){
  state.page=page;
  draw();publish();
}
function focusCell(id,k='c'){
  const el=field(id,k);
  el.focus();el.select();
}
function problem(){return $('input[aria-invalid=true]')}
function errorFor(el,message){
  el.setAttribute('aria-invalid','true');
  warn(find(el.dataset.id).name+' · '+labels[el.dataset.key]+'　'+message);
  progress();
}
function commit(el){
  const {id,key}=el.dataset;
  try{
    const changed=Readings.commit(book,id,key,el.value);
    el.value=find(id)[key];
    el.removeAttribute('aria-invalid');
    if(!problem()) warn();
    if(changed){
      dirty=true;undoIndex=book.log.length-1;
      tell();publish();
    }
    progress();
    return true;
  }catch(err){errorFor(el,err.message);return false}
}
function blockInvalid(){
  const bad=problem();
  if(!bad) return false;
  warn(find(bad.dataset.id).name+' · '+labels[bad.dataset.key]+'　请更正输入或留空。按 Esc 可还原。');
  bad.focus();
  return true;
}
function restoreLast(){
  const previous=book.log[undoIndex];
  if(!previous)return;
  const {id,key,before}=previous;
  try {
    Readings.commit(book,id,key,before);
    dirty=true;undoIndex=-1;
    field(id,key).value=before;
    if(key!=='c')state.ratios=true;
    if(state.group!=='all') state.group=groupFor(find(id));
    cursor=id;
    go('entry');
    tell('已撤销 '+find(id).name+' 的修改，变更过程保留在历史中。');
  }catch(error){warn(error.message)}
}
async function copyDraft(){
  const txt=$('[data-draft]');
  try{
    await navigator.clipboard.writeText(txt.textContent);
    tell('已复制英文草稿。');
  }catch{
    const s=window.getSelection();
    const range=document.createRange();range.selectNodeContents(txt);
    s.removeAllRanges();s.addRange(range);
    let copied=false;
    try{copied=document.execCommand('copy')}catch{}
    tell(copied?'已复制英文草稿。':'已选中英文草稿，请使用设备的复制功能。');
  }
}
root.addEventListener('focusin',event=>{
  const el=event.target;
  if(el.matches('input[data-id]')) chooseRow(el.dataset.id);
});
root.addEventListener('focusout',event=>{
  if(event.target.matches('input[data-id]'))commit(event.target);
});
root.addEventListener('keydown',event=>{
  const el=event.target;
  if(!el.matches('input[data-id]')||event.isComposing)return;
  const {id,key}=el.dataset;
  if(event.key==='Escape'){
    event.preventDefault();
    el.value=find(id)[key];
    commit(el);el.select();
  }else if(event.key==='Enter'){
    event.preventDefault();
    if(!commit(el))return;
    const list=rowsOf(state.group);
    const idx=list.findIndex(r=>r.id===id)+(event.shiftKey?-1:1);
    if(list[idx])focusCell(list[idx].id,key);
    else el.blur();
  }
});
root.addEventListener('click',event=>{
  const btn=event.target.closest('button');
  if(!btn||btn.disabled)return;
  const active=document.activeElement;
  if(active?.matches('#ln-readings input[data-id]'))commit(active);
  if(blockInvalid())return;
  tell();warn();
  const {group,jump,target,action}=btn.dataset;
  if(jump){focusCell(jump);return}
  if(group||target){
    state.group=group||target;
    const list=rowsOf(state.group);cursor=(list.find(r=>!r.c)||list[0]).id;
    go('entry');return;
  }
  if(Object.hasOwn(sectionLabels,action)){go(action);return}
  if(action==='ratios'){state.ratios=!state.ratios;viewEntry();publish();return}
  if(action==='preview'){go('draft');return}
  if(action==='copy'){copyDraft();return}
  if(action==='undo'){restoreLast();return}
  if(action==='resume'){state.group='all';go('entry');return}
  if(action==='next'){
    const next=rowsOf(state.group).find(r=>!r.c)||book.rows.find(r=>!r.c);
    if(!next){go('draft');return}
    if(state.group!=='all'&&groupFor(next)!==state.group)state.group=groupFor(next);
    cursor=next.id;go('entry');focusCell(cursor);return;
  }
  localAction(action);
});
renderInputs();
