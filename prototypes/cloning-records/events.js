const nl=String.fromCharCode(10);
let backPage='day';
function download(name,text,type='text/plain'){
  const url=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;root.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),15000);
}
function saveBook(){
  validate(db);
  const data=JSON.stringify({book:db,day,job:jobID,aid});
  check(new Blob([data]).size<=32000000,'副本超过 32 MB，当前原型暂不支持。');
  download('LabNote-'+day+'.cloning.json',data,'application/json');
  message('已请求下载本地副本。请核对下载文件，页面刷新后需重新打开副本。');
}
function exportBrief(){
  const out=['LabNote / Cloning / Daily record',day,'Offline demonstration'];
  for(const {title,lines} of [...briefData(),{title:'Analysis & follow-up',lines:[follow()||'None recorded.']}]){
    out.push('',title,...(lines.length?lines.map(x=>'- '+x):['None recorded.']));
  }
  download('Daily-record-'+day+'.txt',out.join(nl));
}
function exportArchive(){
  const a=attempt(aid);
  const lines=['LabNote / Cloning / Offline demonstration',tag(aid),a.date+' · '+a.file,'Parent attempt · '+(a.parent?tag(a.parent):'None'),a.reason||'','Record index'];
  for(const j of enrolled(aid)){
    const p=part(j,aid);
    lines.push('',j.id+' / '+j.title+' / '+j.kind,'Planned '+j.date+' / '+(p.confirmed?'Record confirmed '+p.confirmed:'Confirmation pending'),
      'Source · '+(j.file||'Not recorded'),j.protocol,p.node,j.plan,j.common,p.note);
    for(const loc of p.locations)lines.push([j.id,aid,rowText(j,loc),loc.file||j.file].filter(Boolean).join(' · '));
    lines.push(...printRowRefs(db,j,aid));
    if(j.kind===GEL){
      lines.push('Group reference · '+(p.ref||'Not recorded'));
      for(const r of partRows(j,aid)){
        const s=sample(r.sid);
        if(r.marker)lines.push('L'+r.pos+' · Shared marker · '+(r.observation||'Source not recorded'));
        else lines.push('L'+r.pos+' · '+s.id+' / '+s.name+' · '+(r.ref?'Lane reference · '+r.ref:'Group reference'),
          'Observation · '+(r.observation||'Not recorded'),'Owner assessment · '+(r.judgement||'Not recorded'));
      }
    }
    for(const l of j.links.filter(x=>x.aid===aid))lines.push(['Source reference',l.state,l.source,tag(l.from),l.sid,l.external,l.snapshot].filter(Boolean).join(' · '));
    for(const x of db.jobs)for(const l of x.links.filter(l=>l.source===j.id&&l.from===aid))lines.push(['Referenced by',l.state,x.id,tag(l.aid),l.sid,l.external].filter(Boolean).join(' · '));
  }
  lines.push('','Sample and report index');
  for(const s of entries(aid)){
    lines.push('',[s.id,s.name,'Original label '+(s.label||'not recorded'),s.created].join(' · '));
    for(const r of docs(s.id))lines.push([r.id,r.type,r.file,r.date,r.note].join(' · '));
    lines.push(['Owner review',s.review,s.reviewDate,s.basis].filter(Boolean).join(' · '),'Benchling ID · '+(s.bench||'Not recorded'),'Location · '+(s.storage||'Not recorded'));
  }
  download('Archive-'+aid+'-'+day+'.txt',lines.join(nl));
}
function navigate(date){
  if(!validDate(date))return;
  day=date;panel=null;
  if(page==='work'||page==='day'){
    const list=forDay();jobID='';
    if(list.length)chooseJob(list.find(j=>j.parts.some(p=>!p.confirmed))||list[0]);
    else page='day';
  }
}
function moveTo(selector){
  const element=$(selector);
  if(element)element.scrollIntoView({block:'nearest'});
}
function run(action){
  const [act,x,y,z]=action.split(':');
  const j=findJob(jobID);let focus='';
  if(act==='save'){saveBook();return}
  if(act==='export'){exportBrief();return}
  if(act==='archiveDownload'){exportArchive();return}
  if(act==='image'){$('[data-imgfile]').click();return}
  if(act==='apply'){
    const prev=panel.kind;submit();
    if(panel)return;
    if(['report','sample','review'].includes(prev)&&page==='files')focus='.info';
  }else if(act==='cancel')panel=null;
  else if(Object.hasOwn(labels,act)){panel={kind:act,id:x};focus='[data-error]'}
  else{
    panel=null;
    switch(act){
      case 'compare':
        compareKind=isSheet(j)?j.kind:(db.jobs.find(isSheet)?.kind||'');
        compareAll=!forDay().some(x=>x.kind===compareKind);page='compare';break;
      case 'scope':compareAll=x==='all';break;
      case 'copyfields':{
        const layout=db.jobs.filter(q=>q.kind===compareKind&&q.columns?.length).sort((a,b)=>b.date.localeCompare(a.date))[0]?.id;
        panel={kind:'new',category:compareKind,layout};break;
      }
      case 'together':showTogether=!showTogether;break;
      case 'selectrow':aid=x;selectedEntry=y;linkedJob='';focus='[data-inspector]';break;
      case 'jump':case 'entry':case 'backentry':{
        const t=act==='backentry'?backToEntry:{job:x,owner:y,id:z};
        const target=findJob(t?.job);
        check(target&&rowAt(target,t.owner,t.id),'找不到该记录行。');
        const previous=act==='jump'?{job:jobID,owner:aid,id:selectedEntry}:null;
        chooseJob(target,t.owner);showTogether=false;selectedEntry=t.id;page='work';mode='actual';
        backToEntry=previous;focus='[data-inspector]';break;
      }
      case 'prev':navigate(shiftDate(day,-1));break;
      case 'next':navigate(shiftDate(day,1));break;
      case 'day':if(x)navigate(x);page='day';break;
      case 'overview':page='day';break;
      case 'history':if(page!=='history')backPage=page;page='history';break;
      case 'return':page=backPage;break;
      case 'files':case 'brief':page=act;break;
      case 'work':
        if(x){chooseJob(findJob(x),y);mode='actual'}
        if(!x&&!j&&forDay().length)chooseJob(forDay()[0]);
        page='work';focus=z?'[data-pos="'+z+'"]':'.ledger h2';break;
      case 'plan':case 'actual':mode=act;break;
      case 'focus':aid=x;showTogether=false;selectedEntry='';backToEntry=null;activeSample='';linkedJob='';showImage=false;break;
      case 'photo':showImage=!showImage;break;
      case 'file':
        page='files';aid=x;archiveSection='history';activeSample='';linkedJob=y||'';
        focus=y?'[data-node="'+y+'"]':'.ledger h2';break;
      case 'detail':page='files';archiveSection='samples';activeSample=x;aid=sample(x).aid;focus='.info';break;
      case 'timeline':archiveSection='history';break;
      case 'samples':archiveSection='samples';break;
      case 'lookup':{
        const key=norm(val('lookup',true,true)),s=db.samples.find(q=>q.bench&&norm(q.bench)===key);
        check(s,'没有找到对应的 Benchling 编号。');
        aid=s.aid;activeSample=s.id;archiveSection='samples';linkedJob='';focus='.info';break;
      }
      default:return;
    }
  }
  draw();persist();
  if(panel)moveTo('.edit h2');else if(focus)moveTo(focus);
}
function inlineChange(el){
  const [k,id]=el.dataset.field.split(':'),v=el.value.trim(),j=findJob(jobID);
  if(k==='lookup')return;
  if(!['source','raw'].includes(k)&&!english(v)){
    el.setCustomValidity('请用英文填写记录。');el.reportValidity();
    return;
  }
  if(['raw','content','interpretation'].includes(k)||/^ex[0-9]+$/.test(k))sheetChange(j,k,id,v);
  else if(k==='follow'){
    let entry=db.notes.find(n=>n.date===day);
    if(!entry){entry={date:day,text:''};db.notes.push(entry)}
    update(entry,'text',v,day+' / Follow-up');
  }else if(k==='source'){
    if(!j.image){
      update(j,'file',v,j.id);
      if(j.kind===GEL){showImage=false;$('.source').outerHTML=shared(j)}
    }
  }else if(k==='note')update(part(j,aid),'note',v,j.id+' / '+tag(aid));
  else if(k==='node')update(part(j,id),'node',v,j.id+' / '+tag(id));
  else if(['plan','protocol','common'].includes(k))update(j,k,v,j.id);
  else if(['obs','judge'].includes(k)){
    const row=partRows(j,aid).find(r=>r.id===id);
    if(!row)return;
    update(row,k==='obs'?'observation':'judgement',v,j.id+' / L'+row.pos+' / '+(row.marker?'Marker':row.sid));
  }
  footer();
}
function fail(err){
  if(panel&&$('[data-error]'))$('[data-error]').textContent=err.message;
  else message(err.message,true);
}
root.addEventListener('click',ev=>{
  const b=ev.target.closest('button');
  if(!b||!root.contains(b))return;
  const invalid=$('main :invalid');
  if(invalid&&!panel){invalid.reportValidity();return}
  try{run(b.dataset.act||b.dataset.go)}catch(err){fail(err)}
});
root.addEventListener('keydown',ev=>{
  if(ev.key==='Escape'&&panel)run('cancel');
  if(ev.key==='Enter'&&ev.target.dataset.field==='lookup')try{run('lookup')}catch(err){fail(err)}
});
root.addEventListener('input',ev=>{
  if(ev.target.dataset.field&&!panel)ev.target.setCustomValidity('');
});
root.addEventListener('change',async ev=>{
  const t=ev.target;
  try{
    if(t.matches('[data-bundle]')){
      const file=t.files?.[0];t.value='';if(!file)return;
      check(file.size<=32000000,'请选择 32 MB 以内的记录副本。');
      const data=JSON.parse(await file.text()),saved=validate(data.book);
      check(validDate(data.day),'记录日期有误。');
      db=saved;day=data.day;page='work';mode='actual';panel=null;dirty=false;
      chooseJob(findJob(data.job)||forDay()[0]||db.jobs[0],data.aid);archiveSection='history';
      notice='已打开本地副本。';draw();persist();return;
    }
    if(t.matches('[data-imgfile]')){
      const file=t.files?.[0];t.value='';if(!file)return;
      check(['image/png','image/jpeg','image/webp'].includes(file.type)&&file.size<=8000000,'请选择 8 MB 以内的 PNG、JPEG 或 WebP 图片。');
      const id=jobID,original=db;
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('文件读取失败。'));reader.readAsDataURL(file)});
      const img=new Image();img.src=data;await img.decode();
      check(id===jobID&&page==='work'&&original===db&&!panel,'工作页已切换，图片没有附加。');
      check(JSON.stringify(db).length+data.length<30000000,'副本空间不足，请减少图片大小。');
      panel={kind:'image',file,data};draw();return;
    }
    if(t.matches('[data-day]')){
      if(!panel&&!$('main :invalid')&&validDate(t.value)){navigate(t.value);draw();persist()}else t.value=day;
      return;
    }
    if(t.matches('[data-confirm]')){
      const j=findJob(jobID),p=part(j,t.dataset.confirm);
      if($('main :invalid')){t.checked=!!p.confirmed;$('main :invalid').reportValidity();return}
      update(p,'confirmed',t.checked?day:'',j.id+' / '+tag(p.aid));
      notice=attempt(aid).target+(p.confirmed?' 已单独确认。':' 已撤销确认。')+' 原计划 '+j.date+' 保持不变。';
      draw();persist();return;
    }
    if(!t.dataset.field)return;
    if(!panel&&t.dataset.field==='comparison'){compareKind=t.value;draw();persist();return}
    if(!panel){inlineChange(t);return}
    if(t.dataset.field==='kind'){
      $('[data-custom-kind]').hidden=t.value!=='custom';
      $('[data-layout]').hidden=specialKind(t.value);
    }
    if(t.dataset.field==='reuse')$('[data-version]').hidden=t.value!=='new';
    if(t.dataset.field==='owner')$('[data-single]').hidden=t.value==='marker';
    if(t.dataset.field==='source'){
      const [,id]=t.value.split('|');
      $('[data-linked]').innerHTML=id?sel('sid','已有样本（可选）',[['','仅关联记录'],...entries(id).map(s=>[s.id,[s.name,s.id,s.bench].filter(Boolean).join(' · ')])]):'';
    }
  }catch(err){fail(err)}
});
