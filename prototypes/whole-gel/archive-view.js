  // Source material stays separate from the image and its manual display layer.
  const designLabel=r=>r?r.design+' '+r.designVersion:'';
  const groupName=i=>designLabel(sourceBy(doc.links[i]))||'Group '+letter(i);
  const tag=i=>'L'+(i+1);
  const scopeTitle=(a,i)=>a.marker?'Marker':a.own!==null?tag(i)+' · Individual':a.group<0?'':groupName(a.group);
  const fileField=(key,label,limit,placeholder)=>'<label class="gl-field"><span class="gl-small">'+label+'</span><input lang="en" data-context="'+key+'" maxlength="'+limit+'" value="'+escape(doc[key])+'" placeholder="'+placeholder+'"></label>';
  const recordName=()=>[doc.recordId,doc.recordDate].filter(Boolean).join('   /   ');
  function identityFields(){
    return '<div class="gl-pair">'+fileField('recordId','实验编号',48,'Record ID')+
      fileField('recordDate','实验日期',10,'YYYY-MM-DD')+'</div>';
  }
  function markerFields(){
    return '<div class="gl-sect"><h2>Marker 档案</h2>'+
      doc.lanes.map((a,i)=>a.marker?'<label class="gl-field"><span class="gl-small">'+tag(i)+' · 名称或原始记录</span><input data-marker="'+i+'" lang="en" maxlength="100" value="'+escape(a.markerInfo)+'" placeholder="Marker name or source"></label>':'').join('')+
      (doc.lanes.some(a=>a.marker)?'':'<p class="gl-plain">没有指定 Marker 泳道，可在「泳道」中设置。</p>')+'</div>';
  }
  function markerRecord(a){
    return '<h2>Marker · '+tag(l)+'</h2><div class="gl-context">'+escape(a.name)+'</div>'+
      '<label class="gl-field"><span class="gl-small">名称或原始记录</span><input data-marker="'+l+'" lang="en" maxlength="100" value="'+escape(a.markerInfo)+'" placeholder="Marker name or source"></label>'+
      '<label class="gl-field"><span class="gl-small">实际观察 · EN</span><textarea rows="3" data-note="observation" lang="en" maxlength="480" placeholder="Observation">'+escape(a.observation)+'</textarea></label>'+
      '<div class="gl-actions">'+btn('tab:ruler','编辑手动标尺','gl-full')+'</div>';
  }
  function updateContext(){
    const el=$('[data-record-name]');
    if(el)el.textContent=recordName()||'未登记编号和日期';
  }
  function editContext(el){
    if(!el.matches('[data-context],[data-marker]'))return false;
    if(el!==typing){savePoint();typing=el}
    const value=el.value.replace(/[\u0000-\u001f]/g,' ');
    if(el.hasAttribute('data-context'))doc[el.dataset.context]=value;
    else doc.lanes[Number(el.dataset.marker)].markerInfo=value;
    updateContext();updateLedger();repaint();return true;
  }
  function setMembership(i,value){
    const a=doc.lanes[i];
    if(value==='marker'&&(a.own!==null||a.reviews.some(v=>v.text.trim())||a.report.trim())){
      panel();say('此行已有单独标注、判断或报告。为保留原有记录，未改为 Marker。',true);return;
    }
    savePoint();a.marker=value==='marker';a.group=a.marker?-1:Number(value);
    panel();
  }
  function restoreIdentity(x,d,version,check){
    d.recordId='';d.recordDate='';
    if(version<3)return;
    check(validText(x.recordId,48)&&validText(x.recordDate,10));
    d.recordId=x.recordId;d.recordDate=x.recordDate;
    d.lanes.forEach((a,i)=>{
      const b=x.lanes[i];
      check(typeof b.marker==='boolean'&&validText(b.markerInfo,100));
      check(!b.marker||(b.group===-1&&b.own===null&&!a.reviews.some(row=>row.text)&&!a.report));
      a.marker=b.marker;a.markerInfo=b.markerInfo;
    });
  }
  const maxAttached=16*1024*1024;
  function checkedAttachment(img){
    if(img==null)return null;
    if(!validText(img.name,255)||!img.name.trim()||typeof img.data!=='string'||img.data.length>maxAttached||
      !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(img.data))throw Error('请提供有效的 PNG、JPEG 或 WebP 参照原件。');
    return {name:img.name,data:img.data};
  }
  async function validateAttachments(rows){
    for(const r of rows)if(r.image)await decodePicture(r.image);
  }
  async function addAttachment(file){
    if(!file||!draft||working)return;
    working=true;host.inert=true;
    try{
      if(file.size>12*1024*1024)throw Error('参照图片超过 12 MiB。');
      const source=checkedAttachment((await readPicture(file)).src);
      if(!draft.file.trim())draft.file=source.name;
      draft.image=source;panel();
    }catch(err){
      const msg=$('[data-validation]');
      if(msg){msg.textContent=err.message;msg.hidden=false}
      else say(err.message,true);
    }finally{working=false;host.inert=false}
  }
  function viewSource(r){
    if(!r?.image)return '';
    return '<div class="gl-attachment"><img src="'+r.image.data+'" alt="'+escape('Reference · '+r.image.name)+'">'+
      '<div class="gl-wide"><span>'+escape(r.image.name)+'</span>'+btn('originalRef','另存原件','gl-quiet','down')+'</div></div>';
  }
  function sourceEditor(){
    return '<div class="gl-attach-form">'+(draft.image?
      '<img alt="已选参照原件" src="'+draft.image.data+'"><div class="gl-wide"><span>'+escape(draft.image.name)+'</span>'+btn('removeImg','移除','gl-quiet')+'</div>':
      btn('chooseImg','选择参照图片','gl-full','plus')+'<div class="gl-hint">PNG / JPEG / WebP</div>')+'</div>';
  }
  function showCitation(key,button){
    const r=sourceBy(key);
    if(!r)return '<section class="gl-reference"><h3>尚未引用参照</h3><div class="gl-hint">可从档案选择已有版本。</div>'+button+'</section>';
    const missing=!r.text&&!r.image;
    return '<section class="gl-reference">'+
      '<div class="gl-wide"><h3>'+escape(designLabel(r))+'</h3><span class="gl-refno">'+escape(refName(key))+'</span></div>'+
      (missing?'<div class="gl-absent">'+ico('file')+'<div><b>预期图谱未提供</b><span>已登记出处，缺少原图或摘录</span></div></div>':
        viewSource(r)+(r.text?'<div class="gl-excerpt"><div>预期记录原文</div><p lang="en">'+escape(r.text)+'</p></div>':''))+
      '<dl class="gl-facts"><dt>设计文件</dt><dd>'+escape(r.designFile||'未登记')+'</dd><dt>参照出处</dt><dd>'+escape(r.file)+'</dd>'+
        (r.sourceNote?'<dt>来源备注</dt><dd>'+escape(r.sourceNote)+'</dd>':'')+'</dl>'+
      (button?'<div class="gl-wide gl-refactions">'+button+(tab==='expect'&&permission()?btn('supplement',missing?'补入原件':'另存版本','gl-solid','',''):'')+'</div>':'')+
      '</section>';
  }
  function onSourceAction(key){
    switch(key){
      case 'supplement':{
        browse=activeRef();tab='library';if(draft)panel();else beginDraft(sourceBy(browse));return true;
      }
      case 'chooseImg':$('[data-attachment]').click();return true;
      case 'removeImg':draft.image=null;panel();return true;
      case 'originalRef':{
        const r=sourceBy(tab==='library'?browse:tab==='records'?laneKey(current()):activeRef());
        if(r?.image)download(r.image.data,r.image.name);return true;
      }
      case 'reportFile': exportPage();return true;
      default:return false;
    }
  }
  // The caption never shares a coordinate axis with a source file.
  function legendRows(){
    const lines=[],used=new Set();
    for(const [i,a] of doc.lanes.entries()){
      const key=laneKey(a),r=sourceBy(key);
      if(a.marker){lines.push(tag(i)+'  Marker  /  '+(a.markerInfo||'Source not recorded'));continue}
      if(!r)continue;
      if(used.has(key))continue;
      used.add(key);
      const members=doc.lanes.map((it,j)=>laneKey(it)===key?tag(j):'').filter(Boolean).join(', ');
      lines.push(members+'   '+designLabel(r)+'   /   '+r.id+' '+r.version+'   /   '+r.file);
      if(r.text)lines.push('Expected pattern (source text)   '+r.text);
      if(r.image)lines.push('Reference image   '+r.image.name+'   /   See accompanying record');
      if(!r.image&&!r.text)lines.push('Expected pattern not supplied');
    }
    const absent=doc.lanes.map((a,i)=>!laneKey(a)&&!a.marker?tag(i):'').filter(Boolean);
    if(absent.length)lines.push(absent.join(', ')+'   /   Reference not linked');
    return lines;
  }
  function appendCaption(a){
    let y=a.height+14;
    const max=a.width-38;
    const write=(text,fontSize,weight,color)=>{
      let s='';
      const flush=()=>{a.texts.push({s,x:18,y,px:fontSize,color,weight,align:'left',angle:0});y+=fontSize+7;s=''};
      for(const ch of text){
        if(s&&textWidth(s+ch,fontSize,weight)>max)flush();
        s+=ch;
      }
      if(s)flush();
    };
    a.lines.push({x:18,y:y-13,a:a.width-18,b:y-13,sw:1,color:'#c0cdd4'});
    write([doc.recordId||'Record ID not provided',doc.recordDate||'Date not recorded',photo.src.name].join('   /   '),16,600,ink);
    for(const row of legendRows())write(row,15,500,sub);
    a.height=Math.ceil(y+6);return a;
  }
  // A read-only local document. Escape all user text. Embed only validated rasters.
  function exportPage(){
    if(draft)throw Error('请先保存或取消未登记的参照草稿。');
    const a=artwork();
    if(a.texts.some(t=>nonEnglish(t.s))||doc.lanes.some(item=>nonEnglish(item.observation)||item.reviews.some(v=>nonEnglish(v.text))))throw Error('请将图上文字、观察及判断整理为英文再导出。');
    const item=(label,s)=>'<dt>'+label+'</dt><dd>'+escape(s||'Not recorded')+'</dd>';
    const related=new Set();
    const rows=doc.lanes.map((lane,i)=>{
      const r=sourceBy(laneKey(lane));
      if(r)related.add(refKey(r));
      for(const v of lane.reviews)if(v.ref&&v.text)related.add(v.ref);
      const history=lane.reviews.filter(v=>v.ref!==laneKey(lane)&&v.text).map(v=>'<p>Other assessment · '+escape(v.ref||'No reference')+'<br>'+escape(v.text)+'</p>').join('');
      const title=lane.marker?'Marker':r?designLabel(r)+' / '+refKey(r):'Not linked';
      return '<tr><th>'+tag(i)+' · '+escape(lane.name||'Unlabeled')+'</th><td>'+escape(title)+(lane.marker?'<br>'+escape(lane.markerInfo||'Source not recorded'):'')+'</td><td>'+escape(lane.observation||'Not recorded')+'</td><td>'+(lane.marker?'—':escape(review(lane)?.text||'Not recorded'))+history+'</td><td>'+(lane.marker?'—':escape(lane.report||'Not recorded'))+'</td></tr>';
    }).join('');
    const refs=doc.sources.filter(r=>related.has(refKey(r))).map(r=>'<article><h3>'+escape(designLabel(r)+'  /  '+refKey(r))+'</h3><dl>'+
      item('Design file',r.designFile)+item('Reference source',r.file)+(r.sourceNote?item('Source note',r.sourceNote):'')+
      item('Expected pattern · source text',r.text)+item('Attached reference',r.image?.name)+'</dl>'+
      (r.image?'<img src="'+r.image.data+'" alt="'+escape(r.image.name)+'">':'')+'</article>').join('');
    const sheet='<main><h1>Whole-gel record</h1><p>'+(demo?'Illustration only · Not experimental data':'Local record · Draft')+'</p>'+
      '<dl>'+item('Record ID',doc.recordId)+item('Date',doc.recordDate)+item('Original file',photo.src.name)+(doc.source?item('Legacy note',doc.source):'')+'</dl>'+
      '<h2>Whole image and manual annotations</h2>'+vector(a)+
      '<h2>Lane records</h2><table><thead><tr><th>Lane / label</th><th>Design / reference</th><th>Observation</th><th>Personal assessment</th><th>Sequence report location</th></tr></thead><tbody>'+rows+'</tbody></table>'+
      '<h2>Expected pattern · source records</h2>'+(refs||'<p>No reference linked.</p>')+
      '<p>Source attachments are shown independently. A report location does not establish sequence verification.</p></main>';
    download(new Blob([reportHead,sheet,'</body></html>'],{type:'text/html;charset=utf-8'}),stem()+'-record.html');
  }
