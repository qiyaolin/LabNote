const gelStudio=(()=>{
  'use strict';
  /*READERS*/
  const escape=s=>String(s??'').replace(/[&<>"']/g,v=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[v]));
  const bound=(x,l=0,h=1)=>Math.max(l,Math.min(h,x));
  const dupe=obj=>typeof structuredClone==='function'?structuredClone(obj):JSON.parse(JSON.stringify(obj));
  const colors=['#ad4937','#455fa3','#008372','#946124','#7f52a0','#376679','#9e4268','#5f792f'];
  const size=n=>String(n).padStart(2,'0'), letter=i=>'ABCDEFGH'[i];
  const brand='#00685f',ink='#173046',sub='#445b6e';
  const shape={
    back:'M20 12H4m7-7-7 7 7 7',plus:'M12 5v14M5 12h14',
    undo:'M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12h-2',redo:'m16 5 5 5-5 5M21 10H10a6 6 0 0 0 0 12h2',
    file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h6',
    save:'M4 3h13l4 4v14H3V3zM8 3v6h8V3M7 21v-8h10v8',
    down:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    open:'M3 7V4h7l2 3h9v3M2 10h20l-3 10H4z',close:'M6 6l12 12M6 18 18 6',
    go:'M4 12h16m-7-7 7 7-7 7'
  };
  const ico=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="'+shape[name]+'"/></svg>';
  const btn=(key,text,cls='',sym='',extra='')=>'<button type="button" data-g="'+key+'" class="'+cls+'" '+extra+'>'+(sym?ico(sym):'')+text+'</button>';
  const square=(key,label,sym)=>btn(key,'','gl-square',sym,'aria-label="'+label+'"');
  const choice=(key,label,on,cls='')=>btn(key,label,cls,'','aria-pressed="'+on+'"');
  const opt=(value,label,is)=>'<option value="'+value+'" '+(is?'selected':'')+'>'+escape(label)+'</option>';
  const freshMark=(text,y)=>({text,y,tip:y,dx:.28,placed:false});
  /*VIEW*/
  /*ARCHIVE*/
  const blankLane=(name,group,x)=>({name,group,x,marker:false,markerInfo:'',own:null,ref:null,layouts:[],observation:'',report:'',reviews:[]});
  const start=demo=>({
    lanes:(demo?['M','A-01','A-02','B-01','B-02']:['L1','L2','L3','L4','L5']).map((name,i)=>blankLane(name,demo?(i===0?-1:i<3?0:1):-1,(i+.5)/5)),
    groups:demo?[[],[]]:[[]],recordId:demo?'CL-015':'',recordDate:demo?'2026-12-15':'',
    ruler:[],unit:'bp',source:'',angle:0,
    sources:demo?catalog(examples()):[],links:demo?['EP-01@r2','EP-02@r1']:[null],layouts:demo?[[],[]]:[[]]
  });
  // A stylized, watermarked placeholder only. It is never used for imported images.
  function illustration(){
    const c=document.createElement('canvas');c.width=1200;c.height=720;
    const ctx=c.getContext('2d'),g=ctx.createLinearGradient(0,0,0,c.height);
    g.addColorStop(0,'#192431');g.addColorStop(.45,'#233140');g.addColorStop(1,'#172330');
    ctx.fillStyle=g;ctx.fillRect(0,0,c.width,c.height);
    const strokes=[[110,148,199,264,326,395,483,565],[310,499],[298,502],[211,368],[223,371]];
    strokes.forEach((list,i)=>{
      const x=120+240*i;
      ctx.fillStyle='rgba(139,173,193,.05)';ctx.fillRect(x-56,43,112,542);
      ctx.fillStyle='#111d29';ctx.fillRect(x-56,40,112,24);
      for(const [j,y] of list.entries()){
        const w=i===0?40:52;
        ctx.beginPath();ctx.moveTo(x-w,y);ctx.quadraticCurveTo(x,y+4,x+w,y-2);
        ctx.lineWidth=12;ctx.strokeStyle=j%3===0?'#aad0d2':'#ddf1ee';ctx.shadowColor='#bcdde2';ctx.shadowBlur=11;ctx.stroke();ctx.shadowBlur=0;
      }
    });
    ctx.fillStyle='#aac3d0';ctx.textAlign='center';ctx.font='500 25px Arial,sans-serif';ctx.fillText('ILLUSTRATION   /   NOT EXPERIMENTAL DATA',600,670);
    return {image:c,width:c.width,height:c.height,src:{name:'Gel_01_demo.png',data:c.toDataURL('image/png')},note:''};
  }
  let host,doc=start(true),photo=null,demo=true,tab='expect',mode='group',g=0,l=1,focus=0,raw=false,zoom=false,edited=false;
  let past=[],future=[],geometry,drag=null,working=false,typing=null,waiting=null;
  let originalExample=true;
  doc.lanes[0].marker=true;
  doc.lanes[1].observation='Image clear.';
  doc.lanes[2].observation='Image clear.';
  doc.lanes[3].observation='Faint signal.';
  const $=sel=>host.querySelector(sel);
  const current=()=>doc.lanes[l];
  const parent=i=>doc.groups[doc.lanes[i].group]||[];
  const individual=()=>tab==='expect'&&mode==='lane'&&current().own!==null;
  const editable=()=>tab==='ruler'||mode==='group'||individual();
  const marks=()=>tab==='ruler'?doc.ruler:mode==='group'?doc.groups[g]:current().own??parent(l);
  const groupOf=i=>doc.lanes.map((a,n)=>a.group===i&&a.own===null?n:-1).filter(n=>n!==-1);
  function sanitizeSelection(){
    l=bound(l,0,doc.lanes.length-1);g=bound(g,0,doc.groups.length-1);
    focus=bound(focus,0,Math.max(0,marks().length-1));
  }
  function savePoint(){
    if(past.length>=40)past.shift();
    past.push(dupe(doc));future=[];typing=null;edited=true;
  }
  function changed(){
    if(!host?.isConnected)return;
    $('[data-g="undo"]').disabled=!past.length;
    $('[data-g="redo"]').disabled=!future.length;
    $('[data-save-note]').textContent=(demo?'虚构示例':'本地图片')+' · '+(edited?'工程有更改':'整胶视图');
  }
  function historyJump(stack,other){
    if(!stack.length)return;
    typing=null;other.push(dupe(doc));doc=stack.pop();edited=true;raw=false;panel();
  }
  function say(message='',isError=false){
    if(!host)return;
    const out=$('[data-msg]');
    out.textContent=message;out.dataset.error=String(isError);out.hidden=!message;
  }
  const measure=document.createElement('canvas').getContext('2d');
  const font=(px,weight=500)=>weight+' '+px+'px Arial, sans-serif';
  function textWidth(text,px,weight=500){
    measure.font=font(px,weight);
    return measure.measureText(text).width;
  }
  function pendingMarks(){
    return [...doc.groups.flat(),...doc.lanes.flatMap(a=>a.own||[]),...doc.ruler].some(m=>m.text.trim()&&!m.placed);
  }
  function artwork(plain=false){
    const ratio=photo.width/photo.height;
    const width=Math.min(720,Math.max(160,660*ratio));
    const h=width/ratio;
    if(plain)return {width:width+16,height:h+16,image:{x:8,y:8,w:width,h},lines:[],texts:[],hits:[],dots:[],overlap:false};
    const texts=[],lines=[],hits=[],dots=[],occupied=[];
    const words=(s,x,y,px,color=ink,weight=500,align='left',angle=0)=>texts.push({s,x,y,px,color,weight,align,angle});
    const line=(x,y,a,b,color,sw=2)=>lines.push({x,y,a,b,color,sw});
    const right=[];
    doc.groups.forEach((ms,i)=>{
      if(groupOf(i).length)ms.forEach((m,k)=>{if(m.placed&&m.text.trim())right.push({m,k,key:groupOf(i).map(tag).join('/'),color:colors[i],scope:'group',id:i})});
    });
    doc.lanes.forEach((row,i)=>{
      if(row.own)row.own.forEach((m,k)=>{if(m.placed&&m.text.trim())right.push({m,k,key:'L'+(i+1),color:colors[row.group]||brand,scope:'lane',id:i})});
    });
    const visibleRuler=doc.ruler.filter(m=>m.placed&&m.text.trim());
    const margin=Math.ceil(Math.max(15,...visibleRuler.map(m=>textWidth(m.text,20,600)+42),visibleRuler.length?78:15));
    const side=right.length?Math.max(270,...right.map(r=>textWidth(r.key+'  '+r.m.text,22,650)+96)):18;
    const uiScale=plain||doc.lanes.length>9?1:1.15;
    const labelSize=Math.round(22*uiScale);
    const maxName=Math.max(...doc.lanes.map(a=>textWidth(a.name,labelSize,620)));
    const spacing=width/doc.lanes.length;
    const tilt=doc.angle||maxName>spacing*.89;
    const pad=tilt?Math.max(0,.68*maxName-spacing*.5):0;
    const header=(tilt?maxName*.77+35:42)+82;
    const box={x:margin,y:header,w:width,h};
    const edge=margin+width;
    const totalW=edge+Math.max(side,pad+18),totalH=header+h+22;
    let overlap=false;
    doc.lanes.forEach((lane,i)=>{
      const x=margin+lane.x*width,y=header-21;
      const tint=colors[lane.group]||sub;
      const span=doc.lanes,previous=span[i-1],next=span[i+1];
      const left=previous?margin+(lane.x+previous.x)*width*.5:margin;
      const end=next?margin+(lane.x+next.x)*width*.5:edge;
      const fit=(s,available,px,weight)=>{
        if(textWidth(s,px,weight)<=available)return s;
        while(s.length&&textWidth(s+'…',px,weight)>available)s=s.slice(0,-1);
        return s?s+'…':'';
      };
      words(tag(i),x,68,Math.round(17*uiScale),sub,550,'center');
      words(lane.name,x,y,labelSize,ink,620,tilt?'left':'center',tilt?-46:0);
      hits.push({kind:'lane',x:left,y:48,w:end-left,h:header-48,id:i});
      const key=scopeTitle(lane,i);
      if(!key)return;
      const same=a=>a&&a.group===lane.group&&!a.marker&&!lane.marker&&lane.own===null&&a.own===null;
      if(same(previous))return;
      let last=i;
      while(same(span[last+1]))last++;
      const after=span[last+1],right=after?margin+(span[last].x+after.x)*width*.5:edge;
      const cx=(left+right)/2;
      const title=lane.own!==null?(designLabel(sourceBy(laneKey(lane)))||'Individual'):key;
      line(left+5,42,right-5,42,tint,3);
      words(fit(title,right-left-8,labelSize,650),cx,21,labelSize,tint,650,'center');
      hits.push({kind:'heading',x:left,y:0,w:right-left,h:48,id:i});
    });
    if(right.length)words('Manual notes',edge+24,header-21,20,ink,650);
    if(doc.ruler.some(m=>m.placed&&m.text.trim()))words(doc.unit,margin-17,header-21,19,sub,650,'right');
    function label(sideRight,s,color,mark,scope,id,k){
      const y=header+mark.y*h, tip=header+mark.tip*h, px=sideRight?22:20, tw=textWidth(s,px,650);
      const border=sideRight?edge:margin;
      const x=sideRight?edge+40+mark.dx*Math.max(0,side-tw-55):margin-26;
      const bx=sideRight?x:x-tw, cx=sideRight?x-9:x+6, ax=sideRight?edge+5:margin-4;
      const props={scope,id,k};
      if(occupied.some(t=>t.right===sideRight&&Math.abs(t.y-y)<25))overlap=true;
      occupied.push({right:sideRight,y});
      line(ax,tip,cx,y,color,2.5);
      words(s,x,y,px,color,650,sideRight?'left':'right');
      dots.push({x:ax,y:tip,color});
      hits.push({...props,kind:'label',x:bx-6,y:y-19,w:tw+12,h:38});
      hits.push({...props,kind:'tip',x:ax-18,y:tip-19,w:36,h:38});
    }
    right.forEach(({m,k,key,color,scope,id})=>label(true,key+'  '+m.text,color,m,scope,id,k));
    doc.ruler.forEach((m,k)=>{if(m.placed&&m.text.trim())label(false,m.text,sub,m,'ruler',0,k)});
    return {width:Math.ceil(totalW),height:Math.ceil(totalH),image:box,lines,texts,hits,dots,overlap};
  }
  function draw(canvas,a,scale){
    const w=Math.ceil(scale*a.width),h=Math.ceil(scale*a.height);
    if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
    const c=canvas.getContext('2d');c.setTransform(scale,0,0,scale,0,0);
    // Print canvas and exported images share the same neutral paper in both themes.
    c.fillStyle='#fff';c.fillRect(0,0,a.width,a.height);
    const b=a.image;
    c.imageSmoothingQuality='high';c.drawImage(photo.image,b.x,b.y,b.w,b.h);
    a.lines.forEach(p=>{c.strokeStyle=p.color;c.lineWidth=p.sw;c.beginPath();c.moveTo(p.x,p.y);c.lineTo(p.a,p.b);c.stroke()});
    a.dots.forEach(p=>{c.beginPath();c.fillStyle=p.color;c.arc(p.x,p.y,4,0,Math.PI*2);c.fill()});
    for(const t of a.texts){
      c.save();c.font=font(t.px,t.weight);c.fillStyle=t.color;c.textAlign=t.align;c.textBaseline='middle';c.translate(t.x,t.y);
      if(t.angle)c.rotate(t.angle*Math.PI/180);
      c.fillText(t.s,0,0);c.restore();
    }
  }
  function repaint(){
    geometry=artwork(raw);
    const canvas=$('canvas');
    const scale=Math.min(2,4000/Math.max(geometry.width,geometry.height),Math.sqrt(9000000/(geometry.width*geometry.height)));
    draw(canvas,geometry,scale);
    const warn=$('[data-collision]');
    warn.hidden=!geometry.overlap;
    canvas.setAttribute('aria-label',raw?'整胶原图':'整胶标注 · '+geometry.texts.map(t=>t.s).join(' · '));
    const unplaced=$('[data-unplaced]');
    if(unplaced)unplaced.hidden=!pendingMarks();
    updateContext();changed();
  }
  function vector(a){
    const b=a.image;
    const raster=document.createElement('canvas');
    raster.width=photo.width;raster.height=photo.height;
    raster.getContext('2d').drawImage(photo.image,0,0,photo.width,photo.height);
    const src=raster.toDataURL('image/png');
    if(!src.startsWith('data:image/png;base64,'))throw Error('无法嵌入当前图片。原图仍在工程中。');
    const elements=['<svg xmlns="http://www.w3.org/2000/svg" width="'+a.width+'" height="'+a.height+'" viewBox="0 0 '+a.width+' '+a.height+'">',
      '<rect width="100%" height="100%" fill="white"/>',
      '<image x="'+b.x+'" y="'+b.y+'" width="'+b.w+'" height="'+b.h+'" href="'+escape(src)+'"/>'];
    a.lines.forEach(p=>elements.push('<line x1="'+p.x+'" y1="'+p.y+'" x2="'+p.a+'" y2="'+p.b+'" stroke-width="'+p.sw+'" stroke="'+p.color+'"/>'));
    a.dots.forEach(p=>elements.push('<circle cx="'+p.x+'" cy="'+p.y+'" r="4" fill="'+p.color+'"/>'));
    a.texts.forEach(t=>elements.push('<text font-family="Arial, sans-serif" font-size="'+t.px+'" font-weight="'+t.weight+'" text-anchor="'+({left:'start',center:'middle',right:'end'})[t.align]+'" dominant-baseline="central" fill="'+t.color+'" transform="translate('+t.x+' '+t.y+') rotate('+t.angle+')">'+escape(t.s)+'</text>'));
    return elements.join('')+'</svg>';
  }
function inspector(){
    if(tab==='library')return library();
    if(tab==='records')return recordPanel();
    const list=marks(),ruler=tab==='ruler';
    const ranges=()=>{
      const mark=list[focus];if(!mark)return '';
      const range=(key,name)=>'<label class="gl-range"><span>'+name+'</span><input data-move="'+key+'" type="range" min="0" max="100" step="0.5" value="'+(mark[key]*100)+'"><output>'+Math.round(mark[key]*100)+'%</output></label>';
      if(!mark.placed)return '<p class="gl-plain">请在原图上点选指示线的位置。定位前不显示此标签。</p>';
      return '<div class="gl-sect"><div class="gl-small">位置微调 · '+size(focus+1)+'</div>'+range('y','文字高度')+range('tip','线头高度')+(ruler?'':range('dx','横向间距'))+'</div>';
    };
    const editors=()=>{
      if(!editable()||raw)return '';
      const rows=list.map((m,k)=>'<div class="gl-idx">'+choice('pick:'+k,size(k+1),focus===k)+
        '<input data-mark="'+k+'" lang="en" maxlength="'+(ruler?9:30)+'" value="'+escape(m.text)+'" aria-label="'+(ruler?'标尺':'标注')+size(k+1)+'" placeholder="'+(ruler?'Value':'Label in English')+'">'+
        btn('remove:'+k,ico('close'),'gl-quiet','','aria-label="移除标记 '+size(k+1)+'"')+'</div>').join('');
      return '<div class="gl-sect"><div class="gl-wide"><b class="gl-small">'+(ruler?'标尺文字':'图上标签 · EN')+'</b>'+btn('add','添加','gl-quiet','plus',list.length>=(ruler?16:10)?'disabled':'')+'</div>'+
        (rows||'<p class="gl-plain">还没有标注</p>')+ranges()+'</div>';
    };
    if(ruler)return '<h2>手动标尺</h2><div class="gl-mode">'+['bp','kb'].map(u=>choice('unit:'+u,u,doc.unit===u)).join('')+'</div><p class="gl-hint">数值照原记录填写。切换单位只修改标头。</p>'+editors()+markerFields();
    if(tab==='lanes'){
      return '<div class="gl-wide"><h2>泳道与样本</h2>'+btn('spread','等距分布','gl-quiet')+'</div>'+
        '<div class="gl-legend gl-nav">'+btn('newlane','泳道','','plus',doc.lanes.length>=24?'disabled':'')+
        btn('newgroup','组','','plus',doc.groups.length>=8?'disabled':'')+
        btn('angle',doc.angle?'自动角度':'斜排文字','gl-quiet')+'</div>'+
        '<div class="gl-lane gl-small"><span>位置</span><span>名称 · EN</span><span>组别</span></div>'+
        doc.lanes.map((a,i)=>'<div class="gl-lane"><span>L'+(i+1)+'</span><input lang="en" maxlength="24" data-name="'+i+'" aria-label="泳道 '+(i+1)+' 名称" value="'+escape(a.name)+'"><select data-member="'+i+'" aria-label="泳道 '+(i+1)+' 组别">'+opt(-1,'无',a.group===-1&&!a.marker)+opt('marker','Marker',a.marker)+doc.groups.map((x,j)=>opt(j,groupName(j),j===a.group)).join('')+'</select>'+
          btn('droplane:'+i,ico('close'),'gl-quiet','','aria-label="移除泳道 '+(i+1)+'" '+(doc.lanes.length===1?'disabled':''))+'</div>').join('')+
        '<p class="gl-plain">在图上左右拖动名称可调整位置。单独标注随泳道保留。</p><div class="gl-sect"><h2>原图所属实验</h2>'+identityFields()+'</div>';
    }
    const members=groupOf(g);
    const modeBar='<div class="gl-mode">'+choice('mode:group','共用参照',mode==='group')+choice('mode:lane','单泳道',mode==='lane')+'</div>';
    const laneSelector='<select class="gl-full" data-which aria-label="选择单泳道">'+doc.lanes.map((row,i)=>opt(i,'L'+(i+1)+' · '+(row.name||'—')+(row.own?' · 单独标注':''),i===l)).join('')+'</select>';
    const info=mode==='group'?
      '<div class="gl-legend">'+doc.groups.map((ms,i)=>choice('group:'+i,'<span class="gl-dot" style="--Tone:'+colors[i]+'"></span>'+escape(groupName(i)),i===g,'gl-group')).join('')+'</div>'+
      '<div class="gl-context">'+(members.length?'共享泳道　'+members.map(n=>tag(n)+' '+escape(doc.lanes[n].name)).join('　'):'尚无跟随本组的泳道')+'</div>'+
      (doc.lanes.some(a=>a.group===g&&a.own)?'<div class="gl-hint">单独标注　'+doc.lanes.map((a,i)=>a.group===g&&a.own?'L'+(i+1):'').filter(Boolean).join(' · ')+'</div>':''):
      laneSelector+
      '<div class="gl-context">'+(individual()?'独立版本':current().group<0?'未分组':'跟随 '+escape(groupName(current().group)))+'</div>'+
      (individual()?btn('inherit',current().group<0?'取消单独标注':'恢复跟组','gl-quiet','undo'):
       '<p class="gl-hint">'+escape(parent(l).map(m=>m.text).filter(Boolean).join(' · ')||'暂无标注')+'</p><div class="gl-actions">'+btn('detach','单独修改','gl-full')+'</div>');
    if(mode==='lane'&&current().marker)return modeBar+laneSelector+markerRecord(current());
    return '<h2 lang="en">Expected pattern</h2>'+modeBar+info+refArea()+editors();
  }
  function pane(){
    sanitizeSelection();
    updateContext();
    $('[data-tabs]').innerHTML=[['expect','预期参照'],['records','样本记录'],['lanes','泳道'],['ruler','标尺']].map(([k,s])=>choice('tab:'+k,s,tab===k||(k==='expect'&&tab==='library'))).join('');
    $('[data-inspector]').innerHTML=inspector();
    const blocked=raw&&tab!=='records'&&tab!=='library'&&tab!=='expect';
    $('[data-inspector]').inert=blocked;
    $('[data-inspector]').style.opacity=blocked?'0.56':'1';
    $('[data-raw]').hidden=!blocked;
    updateLedger();
    $('[data-modes]').innerHTML=choice('image:plain','原图',raw)+choice('image:mark','整胶标注',!raw);
    typing=null;
  }
  function panel(){
    pane();repaint();
  }
  function loadView(){
    const name=photo.src.name;
    $('[data-nameplate]').textContent=name;
    $('[data-size]').textContent=photo.width+' × '+photo.height+' px';
    $('[data-description]').textContent=photo.note||(demo?'示意图 · 导入原图后将从空白标注开始。':'原图已保留。导出图仅供展示，工程包含原始文件。');
    zoom=false;
    $('.gl-studio').classList.remove('gl-enlarge');
    $('[data-g="zoom"]').textContent='放大';
    panel();
  }
  function install(){
    host.innerHTML='<div class="gl-wide gl-top"><div class="gl-inline">'+square('entry','返回本项记录','back')+'<h1>DNA 整胶记录</h1><span class="ws-code" data-record-name></span></div><div class="gl-tools">'+
      btn('open','打开工程','','open')+btn('save','保存工程','gl-major','save')+
      btn('vector','导出 SVG')+btn('export','导出 PNG','','down')+'</div></div>'+
      '<input type="file" hidden data-attachment accept="image/png,image/jpeg,image/webp"><input type="file" hidden data-refs-file accept=".json,application/json">'+
      '<div data-msg hidden role="status" class="gl-toast"></div><div class="gl-toast" data-confirm hidden><div class="gl-wide"><span>替换将清除未保存的修改。导入新原图时仅保留已登记的非示例参照。</span><div class="gl-inline">'+btn('keep','取消')+btn('replace','继续替换')+'</div></div></div>'+
      '<div class="gl-main"><div><section class="gl-paper"><div class="gl-line"><div class="gl-tools">'+btn('import','导入原图','','plus')+
      '<input hidden type="file" data-image accept="image/png,image/jpeg,image/webp,image/tiff,.tif,.tiff"><input hidden type="file" data-project accept=".json,application/json">'+
      square('undo','撤销','undo')+square('redo','重做','redo')+btn('zoom','放大','gl-zoom')+'</div><div class="gl-mode" data-modes></div></div>'+
      '<div class="gl-studio"><canvas aria-label="整胶标注画布"></canvas></div>'+
      '<div class="gl-file">'+ico('file')+'<b data-nameplate></b><span data-size></span>'+btn('download','另存原图','gl-quiet')+'</div><div class="gl-file-info" data-description></div></section>'+
      '<div class="gl-warn" data-unplaced hidden>有标签尚未定位。选择该标签后点选原图位置，未定位的标签不出图。</div>'+
      '<div class="gl-warn" data-collision hidden>标签靠得太近，可以拖动文字错开位置。</div>'+
      '<div class="gl-footer"><span>点设计名查参照，点泳道名记观察。</span><span data-save-note></span></div>'+
      '<section class="gl-paper gl-ledger" aria-label="逐泳道记录" data-ledger></section>'+
      '<div class="gl-footer gl-actions"><div class="gl-tags"><span>关联实验记录</span>'+btn('PCR','PCR')+btn('Gibson','Gibson')+'</div>'+btn('entry','返回本项记录','gl-quiet','back')+'</div></div>'+
      '<aside class="gl-paper"><div class="gl-tabs" data-tabs></div><div class="gl-warn" data-raw hidden>当前只看原图。'+btn('image:mark','返回标注','gl-quiet')+'</div><div class="gl-pane" data-inspector></div></aside></div>'+
      '<div class="gl-wide gl-bottom"><span class="gl-hint">工程保留原图、版本、标注和逐样本记录。可在「记录」中选择要带回的示例样本。</span>'+btn('link','带回原图文件名','','go')+'</div>';
    loadView();
  }
  function point(ev){
    const box=$('canvas').getBoundingClientRect();
    return {x:(ev.clientX-box.left)*geometry.width/box.width,y:(ev.clientY-box.top)*geometry.height/box.height};
  }
  function match(p){
    return geometry.hits.slice().reverse().find(a=>p.x>=a.x&&p.x<=a.x+a.w&&p.y>=a.y&&p.y<=a.y+a.h);
  }
  function pointerdown(ev){
    if(!ev.target.matches('canvas')||raw||drag||working||ev.button!==0)return;
    const p=point(ev),hit=match(p);
    if(!hit){
      const b=geometry.image;
      if((tab==='expect'||tab==='ruler')&&editable()&&marks()[focus]?.placed===false&&p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h){
        ev.preventDefault();savePoint();
        const m=marks()[focus];m.y=m.tip=bound((p.y-b.y)/b.h);m.placed=true;panel();
      }
      return;
    }
    ev.preventDefault();
    if(hit.kind==='heading'){
      l=hit.id;focus=0;
      if(current().marker){tab='records'}
      else if(current().own!==null){tab='expect';mode='lane'}
      else {tab='expect';mode='group';g=current().group}
      panel();return;
    }
    if(hit.kind==='lane'){tab='lanes';l=hit.id}
    else {
      tab=hit.scope==='ruler'?'ruler':'expect';
      if(tab==='expect'){
        mode=hit.scope;
        if(mode==='group')g=hit.id;else l=hit.id;
      }
      focus=hit.k;
    }
    pane();
    drag={p,hit,base:dupe(hit.kind==='lane'?doc.lanes[l]:marks()[focus]),id:ev.pointerId,moving:false};
    ev.target.setPointerCapture(ev.pointerId);
    ev.target.style.cursor='grabbing';
  }
  function pointermove(ev){
    if(!ev.target.matches('canvas'))return;
    const p=point(ev);
    if(!drag){ev.target.style.cursor=match(p)?'grab':'';return}
    if(drag.id!==ev.pointerId)return;
    const {hit,base}=drag,b=geometry.image, dx=p.x-drag.p.x,dy=p.y-drag.p.y;
    if(!drag.moving){
      if(Math.abs(dx)+Math.abs(dy)<1)return;
      drag.moving=true;savePoint();
    }
    if(hit.kind==='lane'){
      const low=l?doc.lanes[l-1].x+.008:0,high=l+1<doc.lanes.length?doc.lanes[l+1].x-.008:1;
      if(low<=high)doc.lanes[l].x=bound(base.x+dx/b.w,low,high);
    }else{
      const m=marks()[focus];
      if(hit.kind==='tip')m.tip=bound(base.tip+dy/b.h);
      else {
        m.y=bound(base.y+dy/b.h);
        if(tab!=='ruler')m.dx=bound(base.dx+dx/Math.max(40,geometry.width-(b.x+b.w)-hit.w-43));
      }
    }
    repaint();
  }
  function pointerup(ev){
    if(!drag||drag.id!==ev.pointerId)return;
    const canvas=$('canvas');
    if(canvas.hasPointerCapture(drag.id))canvas.releasePointerCapture(drag.id);
    if(!drag.moving&&drag.hit.kind==='lane')tab='records';
    canvas.style.cursor='';drag=null;panel();
  }
  function input(el){
    if(working||editContext(el)||typeArchive(el)||raw)return;
    if(!el.matches('[data-mark],[data-name],[data-move]'))return;
    if(typing!==el){savePoint();typing=el}
    if(el.type!=='range'&&/[\u0000-\u001f]/.test(el.value))el.value=el.value.replace(/[\u0000-\u001f]/g,' ');
    if(el.hasAttribute('data-mark'))marks()[Number(el.dataset.mark)].text=el.value;
    else if(el.hasAttribute('data-name')){doc.lanes[Number(el.dataset.name)].name=el.value;updateLedger()}
    else {
      marks()[focus][el.dataset.move]=el.valueAsNumber/100;
      el.nextElementSibling.textContent=Math.round(el.valueAsNumber)+'%';
    }
    repaint();
  }
  function spread(){
    doc.lanes.forEach((a,i)=>a.x=(i+.5)/doc.lanes.length);
  }
  function mutate(k,v){
    const n=Number(v);
    if(k==='undo'||k==='redo'){historyJump(...(k==='undo'?[past,future]:[future,past]));return}
    if(k==='image')raw=v==='plain';
    if(k==='tab'){
      if(tab==='records'&&v==='expect'){
        mode=current().group<0||current().own!==null?'lane':'group';
        if(mode==='group')g=current().group;
      }
      tab=v;if(tab!=='records')raw=false;focus=0;
    }
    if(k==='mode'){mode=v;focus=0;if(mode==='group'&&current().group>=0)g=current().group}
    if(k==='group'){g=n;l=groupOf(g)[0]??l;focus=0}
    if(k==='pick')focus=n;
    if(['image','tab','mode','group','pick'].includes(k)){panel();return}
    if(raw)raw=false;
    savePoint();
    if(k==='detach'){
      const copy=dupe(parent(l));
      current().ref=laneKey(current());current().own=copy;focus=0;
    }
    if(k==='inherit'){current().own=null;current().ref=null;current().layouts=[];focus=0}
    if(k==='add'){
      const list=marks(),y=0;
      list.push(freshMark('',y));focus=list.length-1;
    }
    if(k==='remove')marks().splice(n,1);
    if(k==='newgroup'){doc.groups.push([]);doc.links.push(null);doc.layouts.push([]);g=doc.groups.length-1}
    if(k==='newlane'){doc.lanes.push(blankLane('L'+(doc.lanes.length+1),-1,.9));spread()}
    if(k==='droplane'){doc.lanes.splice(n,1);spread()}
    if(k==='spread')spread();
    if(k==='angle')doc.angle=doc.angle?0:1;
    if(k==='unit')doc.unit=v;
    panel();
    if(k==='add')$('[data-mark="'+focus+'"]')?.focus();
    if(k==='newgroup')say('已增加 '+groupName(g)+'，可以在泳道列表指定成员。');
  }
  const cleanName=name=>name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/^\.+/,'').slice(0,255)||'Whole-gel';
  const stem=()=>cleanName(photo.src.name).replace(/\.[^.]+$/,'').slice(0,85);
  function download(data,name){
    if(!data)throw Error('浏览器无法生成此大小的图片。');
    const link=document.createElement('a');
    const binary=data instanceof Blob;
    link.href=binary?URL.createObjectURL(data):data;
    link.download=cleanName(name);host.append(link);link.click();link.remove();
    if(binary)setTimeout(()=>URL.revokeObjectURL(link.href),45000);
    say('已请求下载 '+name+'。请在本机核对文件。');
  }
  function checked(data){
    const check=x=>{if(!x)throw Error('标注工程格式无效，请核对文件。')};
    const str=(x,n)=>typeof x==='string'&&x.length<=n&&!/[\u0000-\u001f]/.test(x);
    const num=x=>Number.isFinite(x)&&x>=0&&x<=1;
    const valid=(items,scale=false)=>{
      check(Array.isArray(items)&&items.length<=(scale?16:10));
      return items.map(m=>{
        check(m&&str(m.text,scale?9:30)&&num(m.y)&&num(m.tip)&&num(m.dx));
        check(data.version<3||typeof m.placed==='boolean');
        const placeholder=data.version<3&&data.demo&&['Ref. A','Ref. B'].includes(m.text);
        return {text:m.text,y:m.y,tip:m.tip,dx:m.dx,placed:data.version<3?!placeholder:m.placed};
      });
    };
    check(data&&data.format==='labnote.whole-image'&&[1,2,3].includes(data.version)&&data.original&&str(data.original.name,1024)&&typeof data.demo==='boolean');
    const x=data.annotations;
    check(x&&Array.isArray(x.groups)&&x.groups.length>0&&x.groups.length<=8);
    check(Array.isArray(x.lanes)&&x.lanes.length>0&&x.lanes.length<=24&&str(x.source,110)&&[0,1].includes(x.angle)&&['bp','kb'].includes(x.unit));
    const lanes=x.lanes.map((a,i)=>{
      check(a&&str(a.name,24)&&Number.isInteger(a.group)&&a.group>=-1&&a.group<x.groups.length&&num(a.x)&&(!i||x.lanes[i-1].x<a.x));
      return {...blankLane(a.name,a.group,a.x),own:a.own===null?null:valid(a.own)};
    });
    const d={lanes,groups:x.groups.map(m=>valid(m)),ruler:valid(x.ruler,true),unit:x.unit,source:x.source,angle:x.angle};
    restoreArchive(x,d,data.version,check,valid);
    restoreIdentity(x,d,data.version,check);return d;
  }
  async function replacing(file,project){
    if(!file||working)return;
    working=true;
    try {
      host.inert=true;
      say('正在本地读取文件…');
      let incoming,metadata,illustrated=false;
      if(project){
        if(file.size>114*1024*1024)throw Error('工程文件过大。');
        const data=JSON.parse(await file.text());
        metadata=checked(data);await validateAttachments(metadata.sources);
        incoming=await decodePicture(data.original);
        illustrated=data.demo;
      }else{
        incoming=await readPicture(file);
        metadata=start(false);metadata.sources=doc.sources.filter(s=>!s.example);
      }
      if(/[\u0000-\u001f]/.test(incoming.src.name)||incoming.src.name.length>1024)throw Error('请先将文件名改为不带控制字符的简短名称。');
      if(Math.max(incoming.width/incoming.height,incoming.height/incoming.width)>24)throw Error('图片长宽比过大，无法在本编辑器中完整显示。');
      photo=incoming;doc=metadata;demo=illustrated;raw=false;edited=!project;
      originalExample=false;draft=null;browse=null;
      past=[];future=[];drag=null;waiting=null;tab=project?'expect':'lanes';mode='group';focus=g=0;l=Math.min(1,doc.lanes.length-1);
      if(host.isConnected){
        loadView();
        say(project?'已恢复原图、参照、标注和样本记录。':'已导入原图。初始泳道仅供排版，请自行修改数量、标签和分组。');
      }
    }catch(err){say(err instanceof SyntaxError?'文件不是有效的标注工程。':err.message,true)}
    finally{working=false;host.inert=false}
  }
  function storeProject(){
    const obj={format:'labnote.whole-image',version:3,demo,original:photo.src,annotations:doc};
    checked(obj);
    download(new Blob([JSON.stringify(obj)],{type:'application/json'}),stem()+'-whole.labnote.json');
    typing=null;edited=false;changed();
  }
  async function publish(fmt){
    if(raw){say('当前正查看原图。请切回整胶标注后导出，或选择「另存原图」。',true);return}
    const a=artwork();
    if(a.texts.some(x=>/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(x.s)))throw Error('请把图上标签改为英文。文件名和原始记录可保留原文。');
    appendCaption(a);
    const name=stem()+'-whole';
    if(fmt==='SVG'){
      download(new Blob([vector(a)],{type:'image/svg+xml'}),name+'.svg');
      return;
    }
    const canvas=document.createElement('canvas');
    const scale=Math.min(Math.max(2,photo.width/a.image.w),12000/Math.max(a.width,a.height),Math.sqrt(16000000/(a.width*a.height)));
    draw(canvas,a,scale);
    if(canvas.width*canvas.height<=4000000){
      const png=canvas.toDataURL('image/png');
      if(!png.startsWith('data:image/png;base64,'))throw Error('无法导出此尺寸。');
      download(png,name+'.png');
    }else{
      say('正在生成高分辨率 PNG…');
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      download(blob,name+'.png');
    }
  }
  async function click(ev){
    const b=ev.target.closest('button[data-g]');if(!b||b.disabled||working)return;
    const [key,val]=b.dataset.g.split(':');
    say();
    try{
      if(archiveAction(key,val))return;
      if(key==='keep'){waiting=null;$('[data-confirm]').hidden=true;return}
      if(key==='replace'){
        const task=waiting;waiting=null;$('[data-confirm]').hidden=true;
        if(task)await replacing(task.file,task.project);
        return;
      }
      if(key==='entry'){openObservations();return}
      if(key==='PCR'||key==='Gibson'){showSource(key);return}
      if(key==='link'){
        if(state.entries[1].file&&state.entries[1].file!==photo.src.name&&state.entries[1].rows.some(r=>r.receipts?.length)){say('CL-015 已有其他原图的记录快照，请先在当前工作中核对文件。',true);return}
        if(state.entries[1].done){say('这项记录已完成。请在当前工作中撤销完成后再改文件名。',true);return}
        if(currentGelRef(photo.src.name))openObservations();
        else say('文件名过长，请在记录中手动填写。',true);
        return;
      }
      if(key==='open'||key==='import'){
        $(key==='open'?'[data-project]':'[data-image]').click();
        return;
      }
      if(key==='save'){
        if(draft){tab='library';raw=false;panel();say('有尚未登记的参照。请先保存到参照档案，或取消草稿。',true);return}
        storeProject();return;
      }
      if(key==='download'){download(photo.src.data,photo.src.name);return}
      if(key==='export'||key==='vector'){await publish(key==='vector'?'SVG':'PNG');return}
      if(key==='zoom'){
        zoom=!zoom;
        $('.gl-studio').classList.toggle('gl-enlarge',zoom);
        b.textContent=zoom?'适应':'放大';
        b.setAttribute('aria-pressed',zoom);
        return;
      }
      mutate(key,val);
    }catch(err){say(err.message||'暂时无法完成。',true)}
  }
  function changeField(el){
    if(el.type==='file'){
      const file=el.files?.[0],project=el.hasAttribute('data-project');
      el.value='';if(!file)return;
      if(el.hasAttribute('data-attachment')){addAttachment(file);return}
      if(el.hasAttribute('data-refs-file')){importCatalog(file);return}
      if(edited||draft){
        waiting={file,project};$('[data-confirm]').hidden=false;
      }else replacing(file,project);
    }
    else if(el.hasAttribute('data-transfer'))previewTransfer();
    else if(el.hasAttribute('data-browse')){browse=refKey(doc.sources[Number(el.value)]);panel()}
    else if(el.hasAttribute('data-which')){l=Number(el.value);focus=0;panel()}
    else if(el.hasAttribute('data-member')){
      setMembership(Number(el.dataset.member),el.value);
    }
  }
  function memo(){
    const ui={tab,mode,g,l,focus};
    // Never send images, notes or the reference catalog to the host.
    return ui;
  }
  function applyMemo(s){
    if(!s||!originalExample)return;
    if(s.sample&&!edited)try{
      doc=checked({version:1,format:'labnote.whole-image',demo:true,original:{name:'Example'},annotations:s.sample});
    }catch{return}
    if(['expect','records','lanes','ruler'].includes(s.tab))tab=s.tab;
    if(['group','lane'].includes(s.mode))mode=s.mode;
    g=Number.isInteger(s.g)?s.g:0;l=Number.isInteger(s.l)?s.l:1;focus=Number.isInteger(s.focus)?s.focus:0;
    sanitizeSelection();
  }
  function remember(){
    clearTimeout(deferred);
    deferred=setTimeout(save,200);
  }
  function mount(container){
    host=container;
    if(!photo)photo=illustration();
    drag=null;waiting=null;install();host.inert=working;
    host.addEventListener('click',ev=>{click(ev);if(ev.target.closest('button'))remember()});
    host.addEventListener('input',ev=>{input(ev.target);remember()});
    host.addEventListener('change',ev=>{changeField(ev.target);remember()});
    host.addEventListener('focusout',()=>{typing=null});
    host.addEventListener('focusin',ev=>{
      const el=ev.target;
      if(el.hasAttribute('data-mark')){
        const k=Number(el.dataset.mark);
        if(k!==focus){
          const placementChanged=marks()[focus]?.placed!==marks()[k]?.placed;
          focus=k;
          if(placementChanged){pane();$('[data-mark="'+k+'"]')?.focus({preventScroll:true});return}
          const m=marks()[k];
          host.querySelectorAll('[data-move]').forEach(field=>{
            field.value=m[field.dataset.move]*100;
            field.nextElementSibling.textContent=Math.round(field.valueAsNumber)+'%';
          });
          host.querySelectorAll('.gl-idx button[aria-pressed]').forEach((b,n)=>b.setAttribute('aria-pressed',n===k));
          const h=$('[data-move]')?.closest('.gl-sect').querySelector('.gl-small');
          if(h)h.textContent='位置微调 · '+size(focus+1);
        }
      }
    });
    host.addEventListener('pointerdown',pointerdown);
    host.addEventListener('touchstart',ev=>{
      if(!raw&&ev.target.matches('canvas')&&ev.touches.length===1&&match(point(ev.touches[0])))ev.preventDefault();
    },{passive:false});
    host.addEventListener('pointermove',pointermove);
    host.addEventListener('pointerup',ev=>{if(drag)remember();pointerup(ev)});
    host.addEventListener('pointercancel',pointerup);
    host.addEventListener('keydown',ev=>{
      if(ev.target.matches('input,textarea,select'))return;
      if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='z'){
        ev.preventDefault();mutate(ev.shiftKey?'redo':'undo');
      }
    });
  }
  return {mount,memo,applyMemo};
})();
