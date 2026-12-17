const labels={new:'添加记录',members:'补充参与档案',target:'新建构建体档案',attempt:'新增尝试',sample:'登记样本',report:'登记已有报告',review:'本人结论与实物登记',link:'关联已有档案',ref:'修改本组参照',lane:'添加泳道',editlane:'更正泳道',image:'附加原图',open:'打开本地副本'};
labels.location='记录对象';
labels.cite='引用已有记录';
labels.column='添加记录字段';
labels.uncite='移除这条引用';
function picker(j){
  return `<fieldset><legend>选择这项记录的参与档案</legend>
  ${join(db.attempts.slice().reverse().filter(a=>!j||!part(j,a.id)).map(a=>`<label class="pick"><input type="checkbox" name="participant" value="${a.id}">${dot(a.id)} ${e(tag(a.id))}<small>${a.date}</small></label>`))||empty('所有档案已参加')}</fieldset>`
}
function sourcePositions(j){
  const list=db.jobs.filter(x=>x!==j);
  return list.flatMap(x=>x.parts.map(p=>[x.id+'|'+p.aid,[x.id,tag(p.aid),x.title].join(' · ')]));
}
function formBody(){
  const j=findJob(panel.kind==="link"&&panel.id||jobID),a=attempt(aid),s=sample(panel.id),date=field('date','记录日期',day,'','type="date"');
  switch(panel.kind){
    case 'cite':return citeForm(j,panel.id);
    case 'uncite':return removeCitationForm(j,panel.id);
    case 'column':return field('column','本项所有参与档案共用的英文栏名','','Column title')+'<small>添加一列空白文本。各档案分别填写，原有记录不变。</small>';
    case 'new':return categoryFields()+field('title','英文记录标题','','Record title')+field('date','原计划日期',day,'','type="date"')+field('protocol','已有 Protocol 或记录模板版本','','Document and version')+field('plan','计划记录内容','','Notes in English')+picker(null);
    case 'members':return picker(j);
    case 'location':{
      const doc=part(j,aid).locations.find(x=>x.id===panel.id);
      return field('label','记录对象名称',doc?.label,'Record label')+
        field('alias','原始标签，允许重复',doc?.alias,'Original label')+
        field('file','独立文件 · 留空引用共同文件',doc?.file,j.file||'File name or folder')+
        field('where','表名、原行号、页码或文档段落',doc?.where,'Sheet, row or section')+
        fieldNote('note','实际记录',doc?.note,'Record in English')+fieldNote('assessment','本人解释',doc?.assessment,'Interpretation in English');
    }
    case 'target':return field('target','构建体名称','','Target name')+field('version','设计版本','','v1')+field('file','设计原文件位置','','Design file')+date;
    case 'attempt':return `<div class="design"><b>${e(tag(aid))}</b><small>${e(a.file)}</small></div>`+
      sel('reuse','设计来源',[['same','沿用此版本'],['new','登记不同设计版本']])+`<div class="stack" data-version hidden>${field('version','新设计版本','','Design version')}${field('file','新设计文件','','Design file')}</div>`+
      field('reason','本次尝试备注','','Notes in English')+date+`<small>保留当前档案。新尝试从空白记录开始。</small>`;
    case 'sample':return field('name','样本名称','','Sample name')+field('label','原始临时标签','','Original label')+date;
    case 'report':return `<b>${e(s.name)} · ${s.id}</b>`+sel('type','已有报告来源',reportTypes,reportTypes[2])+field('file','原始文件或相对路径','','Source file')+date+field('note','报告备注','','Report notes in English');
    case 'review':return `<b>${e(s.name)} · ${s.id}</b>`+sel('review','记录本人的既有判断',decisions,s.review)+sel('basis','对应报告',[['','尚未登记'],...docs(s.id).map(r=>[r.id,r.id+' · '+r.file])],s.basis)+
      field('bench','已有 Benchling 编号',s.bench,'External ID')+field('storage','实物位置',s.storage,'Location')+field('date','判断日期',s.reviewDate||day,'','type="date"')+'<small>报告与判断分别保存。仅在本人确认后登记外部编号，登记内容保存在本地。</small>';
    case 'ref':return field('ref','已有预期参照的编号、版本与位置',part(j,aid).ref,'Reference, version and location')+'<small>只变更本组共用参照。独立参照不变。受影响的旧判断保留在更改历史里。</small>';
    case 'lane':case 'editlane':{
      const r=j.rows.find(x=>x.id===panel.id);
      const choices=db.samples.filter(x=>!!part(j,x.aid)&&(r||x.aid===aid)).map(x=>[x.id,[tag(x.aid),x.name,x.id].join(' · ')]);
      const options=r?.marker?[['marker','Marker · 共用']]:r?choices:[['','请选择'],['marker','Marker · 共用'],...choices];
      return field('pos','原泳道号',r?.pos||'','','type="number" min="1" max="999"')+
      sel('owner','归属样本或 Marker',options,r?.marker?'marker':r?.sid||'')+
      `<div data-single ${r?.marker?'hidden':''}>${field('ref','单独参照 · 留空则沿用本组',r?.ref||'','Reference, version and location')}</div>`+
      (r?'<small>更改样本归属时保留该位置的原始观察，旧判断和独立参照记入更改历史。更正不会替其他档案确认。</small>':'<small>Marker 将出现在本张图的每份参与档案。新样本可先在构建体档案登记。</small>');
    }
    case 'link':return sel('source','选择具体来源与版本',[['','请选择'],...sourcePositions(j)])+
      '<div data-linked></div>'+sel('state','关联性质',[['Recorded','实际引用'],['Planned','计划用途']])+'<small>引用将保留文件名和所选设计版本，不影响完成状态。</small>';
    case 'open':return '<p>打开副本将替换页面中的示例。当前未下载的改动会丢失。</p>'+btn('save',icon('save')+'先下载当前副本','soft');
    case 'image':return `<b>${e(panel.file.name)}</b><p>将此文件作为 ${j.id} 的完整原图。所有参与档案共享同一份原图，已登记的位置和内容保留。</p><small>原图将随本地副本一并保存，可能包含原始元数据。</small>`;
  }
}
function formView(){
  const type=panel.kind;
  return `<section class="sheet edit inset stack">
    <div class="apart"><h2>${labels[type]}</h2>${btn('cancel',icon('close'),'flat','aria-label="取消"')}</div>
    ${['target','new','open'].includes(type)?'':`<span class="muted">${e(tag(aid))}</span>`}
    ${formBody()}<p role="alert" data-error></p>
    <div class="ln-line">${btn('apply',type==='open'?'选择副本':type==='image'?'确认附加':'保存','primary')}${btn('cancel','取消')}</div></section>`;
}
function val(k,required=false,raw=false){
  const v=$('[data-field="'+k+'"]')?.value.trim()||'';
  check(!required||v,'请填写必要内容或选择对应的记录。');
  check(raw||english(v),'请使用英文填写实验记录，文件名和临时标签可按原文保留。');
  return v;
}
function inputDate(){const d=val('date');check(validDate(d),'请选择有效日期。');return d}
function changeRef(j,p,r,v){
  const id=j.id+' / '+tag(p.aid);
  if((r||p).ref===v)return;
  const rows=r?[r]:partRows(j,p.aid).filter(x=>!x.marker&&!x.ref);
  for(const x of rows){
    if(x.judgement)update(x,'judgement','',id+' / L'+x.pos+' / '+(x.ref||p.ref||'Unlinked'));
  }
  update(r||p,'ref',v,id+(r?' / L'+r.pos:''));
}
function submit(){
  const kind=panel.kind,j=findJob(panel.kind==="link"&&panel.id||jobID),a=attempt(aid),s=sample(panel.id);
  switch(kind){
    case 'column':case 'cite':case 'uncite':saveSheetDialog(kind,j,panel.id);break;
    case 'new':case 'members':{
      const ids=[...root.querySelectorAll('input[name="participant"]:checked')].map(b=>b.value);
      check(ids.length,'请至少选择一份参与档案。');
      const added=ids.map(id=>px(id));
      if(kind==='new'){
        const kindName=val('kind')==='custom'?val('customName',true):val('kind',true);
        const layout=findJob(val('layout'));
        check(val('kind')!=='custom'||![...types,'custom'].some(t=>norm(t)===norm(kindName)),'这个类别已有对应入口，请在列表选择。');
        const x={id:nextCode(),kind:kindName,columns:layout&&!specialKind(kindName)?[...(layout.columns||[])]:[],title:val('title',true),date:inputDate(),file:'',common:'',protocol:val('protocol'),plan:val('plan'),parts:added,rows:[],links:[],image:null};
        db.jobs.push(x);log('Created',x.id,'',x.title+' / '+ids.map(tag).join(', '));
        day=x.date;chooseJob(x,ids[0]);page='work';mode='actual';
      }else{
        j.parts.push(...added);log('Enrolled',j.id,'',ids.map(tag).join(', '));mode='actual';aid=ids[0];
      }
      break;
    }
    case 'location':{
      const list=part(j,aid).locations,old=list.find(x=>x.id===panel.id);
      const obj={label:val('label',true),alias:val('alias',false,true),assessment:val('assessment'),file:val('file',false,true),where:val('where'),note:val('note')};
      const name=j.id+' / '+tag(aid);
      if(old)Object.entries(obj).forEach(([k,v])=>update(old,k,v,name+' / '+old.id));
      else{const id=uid(list,'D');list.push({id,...obj,values:(j.columns||[]).map(()=>'')});selectedEntry=id;log('Document position',name+' / '+id,'',obj.label)}
      break;
    }
    case 'attempt':case 'target':{
      const fresh=kind==='target',same=!fresh&&val('reuse')==='same',target=fresh?val('target',true):a.target;
      if(fresh)check(!targets().some(t=>norm(t)===norm(target)),'已有同名档案，请核对目标。不同目标请使用可区分的档案名称。');
      const prev=db.attempts.filter(t=>t.target===target);
      const design=same?a.design:val('version',true),file=same?a.file:val('file',true,true);
      if(!same)check(!prev.some(t=>norm(t.design)===norm(design)),'设计版本已存在。请从对应版本新增尝试。');
      const x={id:uid(db.attempts,'AT'),date:inputDate(),target,design,file,no:'T'+pad(prev.length+1),parent:fresh?'':a.id,reason:val('reason')};
      db.attempts.push(x);aid=x.id;activeSample='';archiveSection='history';linkedJob='';page='files';log('Created',tag(aid),'',file);break;
    }
    case 'sample':{
      const x={id:uid(db.samples,'S'),name:val('name',true),label:val('label',false,true),aid,created:inputDate(),review:decisions[0],bench:'',storage:'',basis:'',reviewDate:''};
      db.samples.push(x);activeSample=x.id;archiveSection='samples';log('Registered',tag(aid)+' / '+x.id,'',x.name);break;
    }
    case 'report':{
      const r={id:uid(db.reports,'P'),sid:s.id,type:val('type'),file:val('file',true,true),date:inputDate(),note:val('note')};
      db.reports.push(r);log('Report',s.id+' / '+r.id,'',r.file);break;
    }
    case 'review':{
      const fields={review:val('review'),basis:val('basis'),bench:val('bench'),storage:val('storage'),reviewDate:inputDate()};
      if(fields.bench){
        check(fields.review===decisions[3],'先登记本人已有的序列确认结果，或暂留外部编号为空。');
        const conflict=db.samples.find(x=>x.id!==s.id&&norm(x.bench)===norm(fields.bench));
        if(conflict)throw Error('编号已属于 '+tag(conflict.aid)+' / '+conflict.name+' ('+conflict.id+')，此次更改没有保存。');
      }
      Object.entries(fields).forEach(([k,v])=>update(s,k,v,tag(s.aid)+' / '+s.id));break;
    }
    case 'ref':changeRef(j,part(j,aid),null,val('ref'));break;
    case 'lane':case 'editlane':{
      const r=j.rows.find(x=>x.id===panel.id),pos=+val('pos',true),owner=val('owner',true);
      check(Number.isInteger(pos)&&pos>0&&pos<1000,'请填写有效的原泳道号。');
      check(!j.rows.some(x=>x.pos===pos&&r!==x),'这个位置已经登记在共同原图中，请核对原泳道号。');
      const sid=owner==='marker'?'':owner,ref=sid?val('ref'):'';
      if(!r){
        j.rows.push(lane(uid(j.rows,'L'),pos,sid,'','',ref));
        log('Lane added',j.id+' / L'+pos,'',sid||'Marker');
      }else{
        const id=j.id+' / L'+r.pos;
        if(r.sid!==sid){
          changeRef(j,part(j,aid),r,'');update(r,'judgement','',id+' / '+r.sid);
          update(r,'sid',sid,id);notice='已更正归属。原位置观察保留，原判断可在更改历史中回查。';
        }else if(sid)changeRef(j,part(j,aid),r,ref);
        update(r,'pos',pos,id);
      }break;
    }
    case 'link':{
      const [source,from]=val('source',true).split('|'),x=findJob(source),sid=val('sid'),state=val('state');
      check(x&&x!==j&&part(j,aid)&&part(x,from)&&(!sid||sample(sid)?.aid===from),'请核对来源。');
      check(!j.links.some(l=>l.aid===aid&&l.source===source&&l.from===from&&l.sid===sid&&l.state===state),'此关联已经存在。');
      j.links.push({aid,source,from,sid,state,snapshot:x.file,version:attempt(from).design,external:sid?sample(sid).bench:''});
      log('Linked',j.id+' / '+tag(aid),'',state+' / '+source+' / '+tag(from)+' / '+sid);break;
    }
    case 'image':{
      update(j,'file',panel.file.name,j.id);j.image=panel.data;showImage=true;log('Image attached',j.id,'',j.file);break;
    }
    case 'open':$('[data-bundle]').click();return;
  }
  panel=null;notice=notice||'已记入本页。';
}
