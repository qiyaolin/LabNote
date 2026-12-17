  // A citation belongs to a specific design version. Only explicit IDs bind it to a record.
  const schema=[
    ['id','参照编号',36,'EP-03'],['version','参照版本',24,'r1'],
    ['design','设计编号 / 名称',72,'Design ID'],['designVersion','设计版本',24,'v1'],
    ['designFile','设计文件或路径（选填）',210,'Design file'],
    ['file','参照文件或档案位置',210,'Reference file or archive location'],
    ['text','预期原文 · EN（选填）',480,'Transcribe the original text']
  ];
  function examples(){
    return [
      {id:'EP-01',version:'r1',design:'Coral',designVersion:'v2',designFile:'Coral_v2.dna',file:'Coral_map_r1.pdf',text:'',sourceNote:'Panel A',example:true},
      {id:'EP-01',version:'r2',design:'Coral',designVersion:'v2',designFile:'Coral_v2.dna',file:'Coral_map_r2.pdf',text:'',sourceNote:'Panel A',example:true},
      {id:'EP-02',version:'r1',design:'Indigo',designVersion:'v1',designFile:'Indigo_v1.dna',file:'Indigo_map.pdf',text:'',sourceNote:'Panel B',example:true}
    ];
  }
  const refKey=r=>r.id+'@'+r.version;
  const sourceBy=key=>doc.sources.find(r=>refKey(r)===key);
  const refName=key=>{const r=sourceBy(key);return r?r.id+' · '+r.version:'未关联参照'};
  const laneKey=a=>a.own!==null?a.ref:doc.links[a.group]??null;
  const activeRef=()=>mode==='group'?doc.links[g]:laneKey(current());
  const permission=()=>mode==='group'||current().own!==null;
  const scopeName=()=>mode==='group'?(groupOf(g).map(tag).join(' · ')||'Group '+letter(g)):'L'+(l+1);
  const review=a=>a.reviews.find(v=>v.ref===laneKey(a));
  const validText=(s,n)=>typeof s==='string'&&s.length<=n&&!/[\u0000-\u001f]/.test(s);
  const nonEnglish=s=>/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s);
  function catalog(rows,legacy=false){
    let size=0;
    if(!Array.isArray(rows)||rows.length>120)throw Error('请使用最多含 120 份版本的参照档案。');
    const seen=new Map();
    for(const raw of rows){
      const r={};
      for(const [name,title,n] of schema){
        const value=raw?.[name];
        if(!validText(value,n)||(!['designFile','text'].includes(name)&&!value.trim()))throw Error('请核对「'+title+'」。');
        r[name]=value.trim();
      }
      if(/@/.test(r.id+r.version))throw Error('参照编号和版本中请勿使用 @。');
      if(nonEnglish(r.text))throw Error('请用英文转录预期记录。原始文件名可以保留原文。');
      r.example=raw.example===true;
      r.sourceNote=legacy?r.text:raw.sourceNote??'';
      if(!validText(r.sourceNote,480))throw Error('来源备注无效。');
      if(legacy)r.text='';
      r.image=legacy?null:checkedAttachment(raw.image);
      size+=r.image?.data.length||0;
      if(size>maxAttached)throw Error('参照图片总量过大，请使用总计不超过 12 MiB 的图片。');
      const key=refKey(r);
      if(seen.has(key))throw Error('参照 '+key+' 已存在。请另填版本，原记录会保留。');
      seen.set(key,r);
    }
    return [...seen.values()];
  }
  function restoreArchive(x,d,version,check,validMarks){
    const empty=()=>d.groups.map(()=>[]);
    if(version===1){
      d.sources=[];d.links=d.groups.map(()=>null);d.layouts=empty();
      return d;
    }
    d.sources=catalog(x.sources,version===2);
    const keys=new Set(d.sources.map(refKey));
    const key=k=>k===null||keys.has(k);
    const series=(rows,parse)=>{
      check(Array.isArray(rows)&&rows.length<=keys.size+1);
      const seen=new Set();
      return rows.map(row=>{
        check(row&&key(row.ref)&&!seen.has(row.ref));seen.add(row.ref);
        return {ref:row.ref,...parse(row)};
      });
    };
    const oldLayout=(rows,active)=>series(rows,r=>{
      check(r.ref!==active);return {marks:validMarks(r.marks)};
    });
    check(Array.isArray(x.links)&&x.links.length===d.groups.length&&x.links.every(key));
    check(Array.isArray(x.layouts)&&x.layouts.length===d.groups.length);
    d.links=x.links.slice();
    d.layouts=x.layouts.map((s,i)=>oldLayout(s,d.links[i]));
    d.lanes.forEach((lane,i)=>{
      const a=x.lanes[i];
      check(key(a.ref)&&(a.own!==null||a.ref===null));
      check(validText(a.observation,480)&&validText(a.report,210));
      lane.observation=a.observation;lane.report=a.report;lane.ref=a.ref;
      lane.reviews=series(a.reviews,row=>{
        check(validText(row.text,480));return {text:row.text};
      });
      lane.layouts=oldLayout(a.layouts,a.ref);
      check(a.own!==null||!lane.layouts.length);
    });
    return d;
  }

  // No image-derived changes to the source collection. Each scope keeps its original
  // layout when switching references. Returning to a version restores its own labels.
  let browse=null,draft=null,revising=false;
  function swapReference(key){
    if(!permission()||key===activeRef()||(key!==null&&!sourceBy(key)))return;
    savePoint();
    const lane=mode==='lane',a=current();
    const history=lane?a.layouts:doc.layouts[g],old=lane?a.own:doc.groups[g];
    if(old.length)history.push({ref:activeRef(),marks:old});
    const pos=history.findIndex(s=>s.ref===key);
    const next=pos===-1?[]:history.splice(pos,1)[0].marks;
    if(lane){a.own=next;a.ref=key}
    else {doc.groups[g]=next;doc.links[g]=key}
    focus=0;tab='expect';panel();
    say(scopeName()+' 已更新。图上标签和本人判断按参照版本分别保留。');
  }
  function citation(key,button=''){return showCitation(key,button)}
  function refArea(){
    return citation(activeRef(),btn('library','参照档案','gl-quiet','go'))+
      (doc.source?'<div class="gl-warn">旧版整胶备注 · '+escape(doc.source)+'<br>未指定设计版本或适用范围</div>':'');
  }
  function beginDraft(base){
    revising=Boolean(base);
    draft=Object.fromEntries(schema.map(([k])=>[k,base&&k!=='version'?base[k]:'']));
    draft.image=base?.image??null;draft.sourceNote=base?.sourceNote||'';
    panel();$('[data-detail="'+(base?'version':'id')+'"]').focus({preventScroll:true});
  }
  function sourceForm(){
    const fields=schema.map(([k,label,n,ph])=>{
      const attr=' lang="en" data-detail="'+k+'" maxlength="'+n+'" placeholder="'+ph+'"';
      return '<label class="gl-field"><span class="gl-small">'+label+'</span>'+
        (k==='text'?'<textarea rows="3"'+attr+'>'+escape(draft[k])+'</textarea>':'<input'+attr+' value="'+escape(draft[k])+'"'+(revising&&k==='id'?' readonly':'')+'>')+'</label>';
    });
    return '<div class="gl-wide"><h2>'+(revising?'另存参照版本':'登记已有参照')+'</h2>'+btn('cancelRef','取消','gl-quiet')+'</div>'+
      sourceEditor()+'<div class="gl-pair">'+fields.slice(0,4).join('')+'</div>'+fields.slice(4).join('')+
      '<label class="gl-field"><span class="gl-small">来源备注 · EN（选填）</span><input data-detail="sourceNote" lang="en" maxlength="480" value="'+escape(draft.sourceNote)+'"></label>'+
      '<div role="alert" class="gl-warn" data-validation hidden></div><div class="gl-actions">'+btn('commitRef','保存到参照档案','gl-major gl-full')+'</div><p class="gl-plain">保存后可选择引用范围。现有记录保持原版本。</p>';
  }
  function library(){
    if(draft)return sourceForm();
    if(!sourceBy(browse))browse=activeRef()??(doc.sources.length?refKey(doc.sources[0]):null);
    const r=sourceBy(browse);
    const linked=doc.lanes.map((a,i)=>laneKey(a)===browse?btn('fromRef:'+i,'L'+(i+1)+' · '+escape(a.name),'gl-quiet'):'').join('');
    const options=doc.sources.map((s,i)=>opt(i,s.id+' · '+s.version+' / '+s.design+' '+s.designVersion+(s.example?' · 示例':''),refKey(s)===browse)).join('');
    return '<div class="gl-wide"><h2>参照档案</h2>'+btn('returnRef',scopeName(),'gl-quiet','back')+'</div>'+
      (r?'<select aria-label="查看参照版本" data-browse class="gl-full gl-actions">'+options+'</select>'+
        citation(browse,btn('revise','另存版本','gl-quiet'))+

        '<div class="gl-sect"><b class="gl-small">本图引用</b><div class="gl-tools">'+(linked||'<span class="gl-hint">尚无泳道引用</span>')+'</div></div>'+
        (permission()?'<div class="gl-actions">'+(browse===activeRef()?btn('unlinkRef',scopeName()+' · 解除引用','gl-full'):
        btn('useRef','将此版引用到 '+scopeName(),'gl-major gl-full'))+'</div>':
        '<p class="gl-plain">跟组泳道如需改用其他参照，请先选择「单独修改」。</p>'):'<p class="gl-plain">还没有参照档案。</p>')+
      '<div class="gl-sect gl-tools">'+btn('register','登记参照','','plus')+btn('importRefs','导入')+
      btn('exportRefs','导出','','',r?'':'disabled')+'</div><p class="gl-plain">导出包含参照图片、出处与原文，不包含本次整胶或样本记录。</p>';
  }
  function recordPanel(){
    if(current().marker)return '<select data-which class="gl-full gl-nav" aria-label="记录泳道">'+doc.lanes.map((item,i)=>opt(i,tag(i)+' · '+item.name,i===l)).join('')+'</select>'+markerRecord(current());
    const a=current(),key=laneKey(a),reviews=a.reviews.filter(r=>r.ref!==key&&r.text.trim());
    const menu=doc.lanes.map((item,i)=>opt(i,'L'+(i+1)+' · '+item.name+(item.marker?' / Marker':item.group<0?'':' / '+(designLabel(sourceBy(laneKey(item)))||groupName(item.group))),i===l)).join('');
    const note=(key,title,value,ph)=>'<label class="gl-field"><span class="gl-small">'+title+' · EN</span>'+
      '<textarea lang="en" data-note="'+key+'" rows="2" maxlength="480" placeholder="'+ph+'">'+escape(value)+'</textarea></label>';
    return '<div class="gl-wide"><h2>逐样本记录</h2>'+btn('toRef','查看参照','gl-quiet')+'</div>'+
      '<select data-which class="gl-full gl-actions" aria-label="记录泳道">'+menu+'</select>'+
      '<div class="gl-rowref">'+escape(designLabel(sourceBy(key))||'未关联设计')+'　'+escape(refName(key))+'</div>'+
      (key?'<details class="gl-history"><summary>查看预期原件</summary>'+citation(key)+'</details>':'')+note('observation','实际观察',a.observation,'Observation')+
      note('judgment','本人判断',review(a)?.text??'','Personal assessment')+
      '<div class="gl-hint">'+(key?'此判断对应 '+escape(refName(key)):'当前判断尚未关联预期参照')+'</div>'+
      (reviews.length?'<details class="gl-history"><summary>其他版本的判断 · '+reviews.length+'</summary>'+
        reviews.map(r=>'<p><b>'+escape(refName(r.ref))+'</b><br>'+escape(r.text)+'</p>').join('')+'</details>':'')+
      '<div class="gl-sect"><label class="gl-field"><span class="gl-small">测序报告引用</span><input data-note="report" maxlength="210" placeholder="Filename or reference" value="'+escape(a.report)+'"></label>'+
      '<p class="gl-plain">仅记录报告位置。序列结论单独确认。</p></div>'+transferPanel();
  }
  // The example notebook is separate from the image project. A deliberate,
  // one-row transfer copies a snapshot. Names never establish the mapping.
  function transferPanel(){
    const rec=state.entries[1];
    if(rec.done)return '<p class="gl-plain">CL-015 已完成，示例记录只读。</p>';
    if(rec.file&&rec.file!==photo.src.name)return '<p class="gl-plain">CL-015 已登记其他文件，当前记录仅保留在整胶工程中。</p>';
    if(photo.src.name.length>142)return '<p class="gl-plain">文件名超出示例记录的长度限制。</p>';
    return '<details class="gl-history gl-sect"><summary>带回当前工作 · CL-015</summary>'+
      '<p>仅替换所选样本的位置和观察，并附上此刻的参照、判断及报告引用。其他样本和完成状态保持原样。</p>'+
      '<select aria-label="对应的示例样本" class="gl-full gl-actions" data-transfer>'+opt('','请选择对应样本',true)+
      visibleRows(1).map(({person,r})=>opt(r,targets[person.owner].name+' / '+targets[person.owner].attempt+' / '+person.key,false)).join('')+'</select>'+
      '<div data-before class="gl-hint"></div><div class="gl-actions">'+btn('sendRow','确认带回这一行','gl-major gl-full','','disabled')+'</div></details>';
  }
  function transferTarget(){
    const val=$('[data-transfer]').value;
    return val===''?null:visibleRows(1).find(item=>item.r===Number(val));
  }
  function previewTransfer(){
    const t=transferTarget();
    $('[data-before]').textContent=t?'原位置和观察 · '+(t.row.actual||'—')+' / '+(t.row.obs||'—'):'';
    $('[data-g="sendRow"]').disabled=!t;
  }
  function transferRow(){
    const t=transferTarget(),rec=state.entries[1];
    if(!t||rec.done||(rec.file&&rec.file!==photo.src.name)||photo.src.name.length>142)return;
    const a=current(),source=sourceBy(laneKey(a));
    const linked={file:photo.src.name,lane:'L'+(l+1),label:a.name,observation:a.observation,
      source:source?dupe(source):null,assessment:review(a)?.text||'',report:a.report};
    t.row.actual=linked.lane;t.row.obs=a.observation;rec.file=linked.file;
    if(!t.row.receipts)t.row.receipts=[];
    if(JSON.stringify(t.row.receipts.at(-1))!==JSON.stringify(linked))t.row.receipts.push(linked);
    go(1);notice={message:'已带回 '+t.person.key+' 的记录。本次示例保留引用时的版本。'};
    change(notice.message);
  }
  function ledger(){
    return '<div class="gl-wide gl-ledger-top"><h2>泳道记录</h2>'+'<div class="gl-inline">'+btn('notes','纯文本','gl-quiet')+btn('reportFile','导出英文图文记录','gl-quiet','down')+'</div></div>'+
      '<div class="gl-rows gl-column"><span>泳道 / 标签</span><span>设计 / 版本</span><span>实际观察</span><span>本人判断</span></div>'+
      doc.lanes.map((a,i)=>{
        const active=(tab==='records'||mode==='lane')?l===i:groupOf(g).includes(i);
        const src=sourceBy(laneKey(a));
        const label=a.marker?'Marker':(designLabel(src)||'未关联');
        const extra=a.marker?(a.markerInfo||'出处未登记'):(src?refName(laneKey(a)):'');
        return btn('record:'+i,'<span class="gl-who"><b>L'+(i+1)+'</b>'+escape(a.name||'—')+'</span>'+
          '<span class="gl-assoc">'+escape(label)+(a.own!==null?' · 单独':'')+'<small>'+escape(extra)+'</small></span><span>'+escape(a.observation||'—')+'</span><span>'+escape(review(a)?.text||'—')+'</span>'+ico('go'),
          'gl-rows','','aria-pressed="'+active+'"');
      }).join('');
  }
  function updateLedger(){
    const out=$('[data-ledger]');
    if(out)out.innerHTML=ledger();
  }
  function typeArchive(el){
    if(el.hasAttribute('data-detail')){
      if(draft)draft[el.dataset.detail]=el.value.replace(/[\u0000-\u001f]/g,' ');
      return true;
    }
    if(!el.hasAttribute('data-note'))return false;
    if(typing!==el){savePoint();typing=el}
    const a=current(),value=el.value.replace(/[\u0000-\u001f]/g,' ');
    if(el.dataset.note==='judgment'){
      let item=review(a);
      if(!item){item={ref:laneKey(a),text:''};a.reviews.push(item)}
      item.text=value;
    }else a[el.dataset.note]=value;
    updateLedger();changed();return true;
  }
  function exportNotes(){
    const field=(label,s)=>label+': '+(s?.trim()||'Not recorded');
    const lines=['Whole-gel record',demo?'Illustration only. No experimental data.':'Local draft. Personal observations and assessments.','Original file: '+photo.src.name,''];
    lines.push(field('Record ID',doc.recordId),field('Date',doc.recordDate),'');
    if(doc.source)lines.push('Legacy image note (unassigned): '+doc.source,'');
    const english=s=>{if(nonEnglish(s))throw Error('请先把观察、判断及手动标注整理为英文。原始文件名可以保留原文。');return s};
    for(const [i,a] of doc.lanes.entries()){
      if(a.marker){
        lines.push(tag(i)+' / '+a.name,'Role: Marker',field('Marker source',a.markerInfo),field('Observation',english(a.observation)),'');continue;
      }
      lines.push('L'+(i+1)+' / '+(a.name||'Unlabeled'),field('Group',a.group<0?'':letter(a.group)),
        'Scope: '+(a.own!==null?'Individual':a.group<0?'Unassigned':'Shared'),
        field('Expected pattern reference',laneKey(a)),
        field('Manual labels',(a.own??parent(i)).map(m=>english(m.text)+(m.placed?'':' (unplaced)')).join(' | ')),
        field('Observation',english(a.observation)),field('Personal assessment',english(review(a)?.text||'')),
        field('Sequence report location',a.report));
      for(const r of a.reviews)if(r.ref!==laneKey(a)&&r.text)lines.push(field('Other assessment ['+(r.ref||'no reference')+']',english(r.text)));
      lines.push('');
    }
    lines.push('Reference catalog');
    for(const r of doc.sources){
      lines.push('',refKey(r)+(r.example?' (example)':''),'Design: '+r.design+' / '+r.designVersion,
        field('Design file',r.designFile),'Reference: '+r.file,field('Source note',r.sourceNote),field('Expected pattern (source text)',r.text),field('Reference attachment',r.image?.name));
    }
    download(new Blob([lines.join(String.fromCharCode(10))],{type:'text/plain;charset=utf-8'}),stem()+'-record.txt');
  }
  async function importCatalog(file){
    if(!file||working)return;
    working=true;host.inert=true;
    try{
      if(file.size>maxAttached+1024*1024)throw Error('参照档案过大。');
      const data=JSON.parse(await file.text());
      if(data?.format!=='labnote.references'||![1,2].includes(data.version))throw Error('请选择 LabNote 参照档案。');
      const incoming=catalog(data.sources,data.version===1).filter(r=>demo||!r.example),extra=[];
      if(!incoming.length)throw Error('未找到可导入的参照。示例参照只用于演示图。');
      for(const r of incoming){
        const old=sourceBy(refKey(r));
        if(!old)extra.push(r);
        else if(JSON.stringify(old)!==JSON.stringify(r))throw Error('版本 '+refKey(r)+' 的内容冲突。本次导入已取消。');
      }
      if(extra.length){
        const all=catalog(doc.sources.concat(extra));
        await validateAttachments(extra);
        savePoint();doc.sources=all;browse=refKey(extra[0]);panel();
      }
      say('新增 '+extra.length+' 份参照，现有引用保持原样。');
    }catch(err){say(err instanceof SyntaxError?'参照档案格式无效。':err.message,true)}
    finally{working=false;host.inert=false}
  }
  function archiveAction(key,val){
    if(onSourceAction(key))return true;
    switch(key){
      case 'fromRef':
      case 'record':
        l=Number(val);tab='records';focus=0;panel();
        if($('[data-tabs]').getBoundingClientRect().top<0)$('[data-tabs]').scrollIntoView({block:'start'});
        return true;
      case 'toRef': mode='lane';tab='expect';raw=false;panel();return true;
      case 'library':
        if(tab==='records')mode='lane';
        browse=activeRef();tab='library';raw=false;panel();return true;
      case 'returnRef': tab='expect';panel();return true;
      case 'register': beginDraft(null);return true;
      case 'revise': beginDraft(sourceBy(browse));return true;
      case 'cancelRef': draft=null;panel();return true;
      case 'commitRef':{
        try{
          if(nonEnglish(draft.sourceNote))throw Error('请用英文填写来源备注。');
          const all=catalog(doc.sources.concat([draft]));
          savePoint();doc.sources=all;browse=refKey(all.at(-1));draft=null;panel();
          say('参照已登记。当前泳道的引用保持原样。');
        }catch(error){
          const msg=$('[data-validation]');msg.textContent=error.message;msg.hidden=false;
        }
        return true;
      }
      case 'useRef': swapReference(browse);return true;
      case 'unlinkRef': swapReference(null);return true;
      case 'exportRefs':{
        const authored=doc.sources.filter(r=>!r.example);
        const data={format:'labnote.references',version:2,sources:authored.length?authored:doc.sources};
        download(new Blob([JSON.stringify(data)],{type:'application/json'}),'references.labnote.json');
        return true;
      }
      case 'importRefs': $('[data-refs-file]').click();return true;
      case 'notes': exportNotes();return true;
      case 'sendRow': transferRow();return true;
      default:return false;
    }
  }
