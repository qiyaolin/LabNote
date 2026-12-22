'use strict';
const $ = selector => document.querySelector(selector);
let book = Workspace.createDay(), day = 15;
const stamp = n => '12 月 '+n+' 日';
const other = n => n === 15 ? 16 : 15;
const page = () => location.hash.slice(1) || 'today';
const rowsToday = () => book.rows.filter(r=>r.day===day);
const text = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function notify(s, problem=false) {
  $('#message').setAttribute('role',problem?'alert':'status');
  $('#message').textContent=s;
}
function progress() {
  const rows=['A','B','C','D'].map(id=>{
    const {completed,total}=Workspace.advance(book,id,day);
    const wait=id==='D' && !(book.received && book.received<=day);
    return `<div class="target${wait?' wait':''}">
      <div class="line"><strong>Plasmid ${id}</strong><span class="state">${Workspace.stage(book,id,day)}</span></div>
      <div class="pair">
        <progress aria-label="Plasmid ${id} 全程进度" value="${completed}" max="${total}"></progress>
        <span>${completed} / ${total}</span>
      </div></div>`;
  }).join('');
  return `<aside class="panel"><div class="line sep"><h2>全程进度</h2><span class="ref">CLONING · 12/${day}</span></div>
    ${rows}<div class="info">各目标分别统计截至当天已确认的事项。示例含此前的进度，等待报告不计为逾期。</div>
  </aside>`;
}
function task(link,ref,title,note,count) {
  return `<a class="linkrow" href="#${link}"><div class="line">
    <div><div class="label"><span class="ref">${ref}</span><span class="tag">${count}</span></div>
    <h3>${title}</h3><p class="muted">${note}</p></div>
    <span class="jump" aria-hidden="true">→</span></div></a>`;
}
function outstanding() {
  const {earlier}=Workspace.endOfDay(book,day);
  const received=book.received && book.received<=day;
  return `<section class="panel"><h2>待接续</h2>
    <div class="item"><div class="line"><b>Plasmid D · Sequencing report</b>
      <span class="tag pending">${received?'待核对':'等待报告'}</span></div>
      <div class="line"><span class="muted">${received?'已于 '+stamp(book.received)+' 收到，尚无结论。':'回件日期未定，不占用当天安排。'}</span>
      ${!book.received?'<button data-action="receive">标记已收到</button>':
        (received?'<button data-action="unreceive">撤销收件</button>':'')}</div></div>
    ${earlier.length?`<div class="item"><div class="line"><b>CL-15 · ${earlier.join('、')}</b>
      <a href="#plan">查看原计划 →</a></div><p class="muted">原定 12 月 15 日测量，待确认。</p></div>`:''}
    ${day===16&&!book.review?'<div class="item"><div class="line"><b>IMG-03 · PL-02 · Well B03</b><a href="#image">查看安排 →</a></div><p class="muted">原定 12 月 15 日阅图，待确认。</p></div>':''}
    <div class="item"><div class="line"><b>IMG-03 · PL-02 · Well B04</b><span class="muted">12 月 14 日</span></div>
      <p class="muted">原定拍摄未完成，尚未改期。</p></div></section>`;
}
function today() {
  const {scheduled,confirmed}=Workspace.endOfDay(book,day);
  const count=Number(scheduled.length>0)+Number(day===15);
  const notes=rowsToday().map(r=>r.id+' '+(r.done?'已确认':Workspace.stage(book,r.id,day)));
  return `<section class="panel"><div class="line sep"><h2>按计划进行</h2><span class="muted">${count} 项工作</span></div>
    ${scheduled.length ? task('execute','CL-15 · '+scheduled.join(' / '),'NanoDrop measurements',
      notes.join('　'),confirmed.length+' / '+scheduled.length+' 已确认'):''}
    ${day===15 ? task('image','IMG-03 · PL-02','Review image from well B03',
      book.review?'已确认查看。B04 仍保留原计划日。':'昨日已保存 B03 孔的原图。今天查看这张图。',book.review?'已确认':'另有安排 · 待查看'):''}
    ${!count?'<p class="quiet">这一天没有已排定的工作。未确认的事项保留在原计划日。</p>':''}
  </section>${outstanding()}`;
}
function sampleRow(r,mode) {
  if(mode==='original') return `<div class="fields">
    <div><b>${r.name}</b><small>${r.id==='C'?'重测浓度':'测量浓度'}</small></div>
    <div>${stamp(r.originalDay)}</div>
    <div class="blank">留空待测</div>
  </div>`;
  const tag=r.done?'采用 v'+r.adopted:'v'+r.revision;
  const source=r.id==='C'?'重测':'测量';
  const name=`<div><b>${r.name}</b><small>${source} · ${tag}</small></div>`;
  const past=r.valueDay && r.valueDay!==r.day;
  if(mode==='plan') return `<div class="fields">${name}
    <div>${stamp(r.day)}<small>${r.day!==r.originalDay?'原定 '+stamp(r.originalDay):'与原计划同日'}</small></div>
    <div>${r.done?'<span class="tag">已确认完成</span>':`<button class="move" data-move="${r.id}">改至 12/${other(r.day)}</button>`}
      <small>${r.c ? r.c+' ng/µL'+(past?' · 12/'+r.valueDay:''):'读数留空'}</small></div>
    </div>`;
  return `<div class="fields">${name}
      <div>${r.valueDay>day ? '<small>读数归属 12/'+r.valueDay+'</small>' :
      `<input class="value" aria-label="${r.name} 浓度 ng/µL" inputmode="decimal" data-value="${r.id}" maxlength="24" placeholder="留空" value="${r.c}">
      ${past?'<small>读数日期 12/'+r.valueDay+'</small>':''}`}</div>
      <label class="tick"><input type="checkbox" aria-label="${r.name} 按 v${r.revision} 完成" data-done="${r.id}" ${r.done?'checked':''}>
      ${r.done?'已完成':'确认完成'}</label>
    </div>`;
}
function work() {
  const mode=page();
  const rows=mode==='execute' ? rowsToday() : book.rows;
  const tabs={original:'原计划',plan:'当前计划',execute:'执行'};
  const [note,second,third,link,action]={
    original:['12 月 14 日定稿 · v1　已确定三份样本共同测量，C 需要重测。以下保留执行前的安排。','原计划日','浓度 ng/µL','plan','对照当前计划'],
    plan:['原计划日为 12 月 15 日。改期只更新所选对象，保留原日期和已录数据。','当前安排','本次变更','execute','查看当日执行'],
    execute:['按样本录入仪器读数，保留原始小数位。重测时留空等待新值。按计划完成的样本分别勾选。','浓度 ng/µL','完成范围','brief','查看英文草稿']
  }[mode];
  return `<article class="panel">
    <div class="line worktitle"><h2>NanoDrop measurements</h2>
      <div class="seg">${Object.entries(tabs).map(([id,label])=>`<a href="#${id}" ${mode===id?'aria-current="page"':''}>${label}</a>`).join('')}</div>
    </div>
    <p class="note">${note}</p>
    ${rows.length ? `<div class="fields-head"><span>样本</span><span>${second}</span><span>${third}</span></div>
      ${rows.map(r=>sampleRow(r,mode)).join('')}`:
      '<p class="quiet">本日未安排这项工作。切回计划可查看所有对象和原定日期。</p>'}
    ${mode==='original'?'<div class="info">读数来源为本次仪器显示值。C 的历史读数仅供回查，本次留空。</div>':'<div id="stats" class="info"></div>'}
    <div class="actions">
      <a class="primary" href="#${link}">${action}</a>
      <a class="secondary" href="#today">返回今日清单</a></div>
    <details class="log" id="history"><summary>${mode==='original'?'来源':'来源与变更记录'}</summary>
      <p>CL-15 · v1　来源为本次已选用的测量记录模板。三个对象共用一项安排，读数与确认分开保留。</p>
      <div id="changes"></div>
    </details>
  </article>`;
}
function updateWork() {
  if(!$('#stats')) return;
  const planning=page()==='plan';
  const rows=planning?book.rows:rowsToday();
  const count=rows.filter(r=>r.c && (planning||r.valueDay===day)).length;
  const carried=rows.filter(r=>r.c && !planning && r.valueDay<day).length;
  $('#stats').textContent=(planning?'本次计划':'当日范围')+'　'+rows.length+' 份样本　·　'+
    (planning?'已有读数 ':'当日读数 ')+count+(carried?'　·　其他日期读数 '+carried:'')+
    '　·　已确认完成 '+rows.filter(r=>r.done).length;
  $('#changes').innerHTML=book.changes.map(c=>`<p>12/${c.when}　${c.id} · ${text(c.text)}</p>`).join('');
}
function imageReview() {
  return `<article class="panel"><h2>Review image from well B03</h2>
    <p class="sub">IMG-03 · Glass-bottom 96-well plate PL-02</p>
    <div class="item"><b>12 月 14 日</b><p class="muted">当日已拍摄 B03 并保存原图，未提供文件位置。B04 未拍摄。加上此前完成的 B01、B02，本次选定的 4 个孔中已完成 3 个。</p></div>
    <div class="item"><b>12 月 15 日</b><p class="muted">计划查看 B03 原图。此示例只演示阅图确认，不包含实验图片。</p>
    <label class="tick"><input type="checkbox" data-review ${book.review?'checked':''}>确认 12 月 15 日已查看 PL-02 的 B03 原图</label></div>
    <div class="actions"><a href="#today" class="primary">返回今日清单</a><a href="#brief" class="secondary">收工简报</a></div>
  </article>`;
}
function review() {
  const draft=Workspace.brief(book,day).split('\n\n').map(group=>{
    const [h,...ps]=group.split('\n');
    return '<section><h3>'+text(h)+'</h3>'+ps.map(p=>'<p>'+text(p)+'</p>').join('')+'</section>';
  }).join('');
  return `<article class="panel">
    <div class="line sep"><h2>英文草稿</h2><span class="tag">未归档</span></div>
    <div class="paper" lang="en">${draft}</div>
    <div class="actions"><a class="primary" href="#plan">回查本次计划</a>
      <button class="secondary" data-action="other">查看 ${stamp(other(day))} 清单 →</button></div>
    </article>`;
}
function render() {
  const selected=page();
  const [nav,scope,title,view]=({
    today:['today','DAILY WORKSPACE','今日工作',today],
    original:['plan','CL-15   /   ORIGINAL PLAN','原计划',work],
    plan:['plan','CL-15   /   PROJECT PLAN','本次计划',work],
    execute:['plan','CL-15   /   WORKSHEET','现场执行',work],
    image:['today','IMG-03   /   REVIEW','阅图记录',imageReview],
    brief:['brief','END OF DAY','收工简报',review]
  })[selected] || ['today','DAILY WORKSPACE','今日工作',today];
  $('nav').querySelectorAll('a').forEach(a=>{
    if(a.hash==='#'+nav) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  $('#scope').textContent='2026　/　'+scope;
  $('#title').textContent=title;
  $('#dates').innerHTML=[15,16].map(n=>`<button data-date="${n}" aria-pressed="${day===n}">12/${n}　${n===15?'周二':'周三'}</button>`).join('');
  $('#content').innerHTML=`<div class="layout"><div>${view()}</div>${progress()}</div>`;
  updateWork();
}
function route(to) {
  if(page()===to) render();
  else location.hash=to;
}
window.addEventListener('hashchange',()=>{notify('');render();window.scrollTo(0,0);});
document.addEventListener('keydown',e=>{
  if(!e.target.matches('[data-value]')) return;
  if(e.key==='Escape') e.target.value=Workspace.readValue(book,e.target.dataset.value);
  if(e.key==='Enter'||e.key==='Escape') e.target.blur();
});
document.addEventListener('change',e=>{
  const input=e.target;
  notify('');
  if(input.dataset.value) {
    try {
      Workspace.recordValue(book,input.dataset.value,input.value);
      input.value=Workspace.readValue(book,input.dataset.value);
      input.removeAttribute('aria-invalid');updateWork();
      $('aside').outerHTML=progress();
    } catch(err) {
      input.value=Workspace.readValue(book,input.dataset.value);
      input.setAttribute('aria-invalid','true');notify(err.message+' 已保留原值。',true);
    }
  } else if (input.dataset.done) {
    const id=input.dataset.done;
    Workspace.setDone(book,id,input.checked);
    const open=$('#history').open;
    render();$('#history').open=open;
    $('[data-done="'+id+'"]').focus({preventScroll:true});
  } else if(input.hasAttribute('data-review')) {
    book.review=input.checked;
  }
});
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b) return;
  notify('');
  if(b.id==='reset') {
    book=Workspace.createDay();day=15;route('today');return;
  }
  if(b.dataset.date) {
    day=Number(b.dataset.date);
    if(page()==='image'&&day===16)route('today');else render();
    return;
  }
  if(b.dataset.move) {
    const id=b.dataset.move, row=Workspace.statusFor(book,id);
    Workspace.reschedule(book,id,other(row.day));
    render();notify('仅 '+id+' 改至 '+stamp(other(row.day))+'。原计划日仍为 '+stamp(row.originalDay)+'。');
    return;
  }
  if(b.dataset.action==='other'){day=other(day);route('today');return;}
  if(b.dataset.action==='receive'||b.dataset.action==='unreceive'){
    book.received=book.received?null:day;render();
  }
});
render();
