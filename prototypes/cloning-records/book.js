// Fictional, local journal. References describe documents, never inferred outcomes.
const fixtureDay='2026-12-15', GEL='DNA gel', REPORT='Reports';
const types=['Design file','PCR / fragment','Backbone / digest','Gibson assembly','Miniprep','Digest record',GEL,'Sample register',REPORT,'Benchling record','Midiprep','Other reference'];
const reportTypes=['Sanger · Genome Québec','Whole plasmid · Plasmidsaurus','Other report'];
const decisions=['Not reviewed','Inconclusive','Not confirmed','Sequence confirmed'];
const e=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const $=selector=>root.querySelector(selector);
const join=items=>items.join('');
function validDate(s){return typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s}
function shiftDate(s,n){return new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10)}
const norm=s=>s.normalize('NFKC').trim().toUpperCase();
const english=s=>typeof s==='string'&&!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(s);
const pad=n=>String(n).padStart(2,'0');
const px=(aid,note='',confirmed='',ref='')=>({aid,note,confirmed,ref,node:'',locations:[]});
const lane=(id,pos,sid,observation='',judgement='',ref='')=>({id,pos,sid,marker:!sid,observation,judgement,ref});
function seed(){
  const attempts=[
    ['A1','Coral','T01','v1','Coral-v1.dna','2026-11-24',''],
    ['A2','Coral','T02','v1','Coral-v1.dna','2026-12-02','A1'],
    ['A3','Coral','T03','v2','Coral-v2.dna','2026-12-10','A2'],
    ['B1','Indigo','T01','v1','Indigo-v1.dna','2026-12-10',''],
    ['C1','Amber','T01','v1','Amber-v1.dna','2026-12-01',''],
    ['C2','Amber','T02','v1','Amber-v1.dna','2026-12-05','C1']
  ].map(([id,target,no,design,file,date,parent])=>({id,target,no,design,file,date,parent}));
  const samples=[
    ['S0','A1','C-early','1'],['S8','A2','C-repeat','1'],
    ['S1','A3','A-01','2'],['S2','A3','A-02','1'],
    ['S3','B1','B-01','1'],['S4','B1','B-02','blue'],['S5','C2','AM-01','A1']
  ].map(([id,aid,name,label])=>({id,aid,name,label,review:decisions[0],bench:'',storage:'',basis:'',reviewDate:'',created:attempts.find(a=>a.id===aid).date}));
  Object.assign(samples.find(s=>s.id==='S2'),{review:decisions[3],bench:'DEMO-017',storage:'Coral register · card 02',basis:'P1',reviewDate:'2026-12-14'});
  const reports=[
    {id:'P1',sid:'S2',type:reportTypes[1],file:'A-02_report.pdf',date:'2026-12-13',note:'Archived by owner.'},
    {id:'P2',sid:'S3',type:reportTypes[0],file:'B-01_read.ab1',date:fixtureDay,note:'Local copy received.'},
    {id:'P3',sid:'S3',type:reportTypes[1],file:'B-01_archive.zip',date:fixtureDay,note:''}
  ];
  const jobs=[];
  function archive(code,date,kind,title,file,aids,protocol=''){
    const j={id:'CL-'+code,date,kind,title,file,protocol,parts:aids.map(a=>px(a,'',date)),rows:[],links:[],plan:'',image:null};
    jobs.push(j);return j;
  }
  archive('001','2026-11-28','Design file','Original design notes','Coral-notes-v1.pdf',['A1']);
  archive('002','2026-12-03','Sample register','Repeat sample index','Coral-repeat.csv',['A2']);
  archive('003','2026-12-09','Miniprep','Preparation log','Amber-log.pdf',['C2']);
  archive('004','2026-12-11','PCR / fragment','PCR records','Fragments.xlsx',['A3','B1'],'Register r2').parts[0].note='Sheet A, row 4.';
  archive('005','2026-12-11','Backbone / digest','Backbone digest records','Backbones.pdf',['A3'],'Register r2');
  archive('006','2026-12-12','Gibson assembly','Assembly records','Assembly.xlsx',['A3','B1'],'Notes r1');
  archive('007','2026-12-13','Miniprep','Sample preparation records','Sample-log.xlsx',['A3','B1']);
  archive('008','2026-12-14','Digest record','Diagnostic digest records','Digest-log.pdf',['A3','B1'],'Log r3');
  archive('009','2026-12-14','Benchling record','Registry cross-reference','Coral-index.csv',['A3']).parts[0].note='DEMO-017';
  archive('014',fixtureDay,'Sample register','Register sample labels','Labels-15.csv',['A3','B1','C2'],'Index v1');
  const gel=archive('015',fixtureDay,GEL,'Record gel observations','Gel_01_demo.png',['A3','B1'],'Image log v3');
  gel.plan='Keep the source image and the original lane order.';
  gel.parts=[px('A3','',fixtureDay,'EP-01 r2'),px('B1','','','EP-02 r1')];
  gel.rows=[lane('L1',1,'','M · Demo index'),lane('L2',2,'S1','Image clear.'),lane('L3',3,'S2','Image clear.'),lane('L4',4,'S3','Faint signal.'),lane('L5',5,'S4')];
  const rep=archive('016',fixtureDay,REPORT,'Link individual reports','Reports/Indigo/',['B1']);
  rep.parts[0].confirmed='';
  const ref=archive('017','2026-12-16','Midiprep','Index existing records','',['A3']);
  ref.parts[0].confirmed='';
  function link(j,owner,id,sid='',state='Recorded'){
    const s=jobs.find(k=>k.id===id);
    j.links.push({aid:owner,source:s.id,from:owner,sid,state,snapshot:s.file,version:attempts.find(a=>a.id===owner).design,external:sid?samples.find(s=>s.id===sid).bench:''});
  }
  link(jobs.find(j=>j.id==='CL-006'),'A3','CL-004');
  link(jobs.find(j=>j.id==='CL-006'),'A3','CL-005');
  link(gel,'A3','CL-008');link(gel,'B1','CL-008');
  link(rep,'B1','CL-015');link(ref,'A3','CL-009','S2','Planned');
  for(const j of jobs){
    j.common='';
    for(const p of j.parts)p.node=j.kind;
  }
  const fragments=jobs.find(x=>x.id==='CL-004');
  fragments.parts[0].note='';
  fragments.parts[0].locations=[
    {id:'D1',label:'Fragment A',file:'',where:'Sheet A, row 4',note:'Source entry copied.'},
    {id:'D2',label:'Fragment B',file:'',where:'Sheet A, row 5',note:''}
  ];
  fragments.parts[1].locations=[{id:'D3',label:'Indigo entry',file:'',where:'Sheet B, row 2',note:''}];
  gel.parts[0].node='Image notes';
  gel.parts[1].node='Image register';
  return {format:'labnote.cloning-journal',version:1,jobs,attempts,samples,reports,logs:[],notes:[]};
}
let db=seed(),page='work',mode='actual',day='2026-12-11',jobID='CL-004',aid='A3',panel=null,dirty=false,persist=()=>{},activeSample='',archiveSection='history',linkedJob='',notice='',showImage=false;
const findJob=id=>db.jobs.find(j=>j.id===id);
const attempt=id=>db.attempts.find(a=>a.id===id);
const sample=id=>db.samples.find(s=>s.id===id);
const tag=id=>{const a=attempt(id);return [a.target,a.no,a.design].join(' · ')};
const entries=id=>db.samples.filter(s=>s.aid===id);
const docs=id=>db.reports.filter(r=>r.sid===id);
const part=(j,id)=>j.parts.find(x=>x.aid===id);
const partRows=(j,id)=>j.rows.filter(r=>r.marker||sample(r.sid).aid===id).sort((a,b)=>a.pos-b.pos);
const enrolled=id=>db.jobs.filter(j=>part(j,id)).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
const forDay=()=>db.jobs.filter(j=>j.date===day);
const allParts=jobs=>jobs.flatMap(j=>j.parts);
const confirmed=list=>list.filter(x=>x.confirmed).length;
const todo=()=>db.jobs.filter(j=>j.date<day&&j.parts.some(p=>!p.confirmed));
const uid=(list,key)=>{let n=list.length+1;while(list.some(x=>x.id===key+n))++n;return key+n};
function nextCode(){
  return 'CL-'+String(1+Math.max(...db.jobs.map(j=>+j.id.slice(3)))).padStart(3,'0');
}
function chooseJob(j,owner){
  if(!j)return;
  selectedEntry='';backToEntry=null;showTogether=!owner;
  jobID=j.id;aid=part(j,owner)?owner:(j.parts.find(p=>!p.confirmed)||j.parts[0]).aid;
  showImage=false;activeSample='';linkedJob='';
}
function log(action,object,before='',after=''){
  db.logs.push({day,time:new Date().toISOString(),action,object,before,after});
  dirty=true;
}
function update(obj,key,value,subject){
  if(obj[key]===value)return;
  log(key,subject,obj[key],value);obj[key]=value;
}
function check(ok,message){if(!ok)throw new Error(message)}
const okText=t=>typeof t==='string'&&t.length<=5000;
function validate(b){
  const assert=x=>check(x,'副本格式、样本归属、档案关联或日期有误，未替换当前记录。');
  assert(b?.format==='labnote.cloning-journal'&&b.version===1);
  const index=(list)=>{
    assert(Array.isArray(list)&&list.length<=10000);
    const map=new Map();
    for(const x of list){assert(x&&/^[A-Za-z0-9-]{1,40}$/.test(x.id)&&typeof x.id==='string'&&!map.has(x.id));map.set(x.id,x)}
    return map;
  };
  const at=index(b.attempts),sa=index(b.samples),rp=index(b.reports),jb=index(b.jobs),registered=new Set(),designs=new Map(),numbers=new Set();
  const valid=(o,keys)=>keys.split(' ').every(k=>okText(o[k]));
  const en=(o,keys)=>keys.split(' ').every(k=>okText(o[k])&&english(o[k]));
  assert(at.size&&jb.size);
  for(const a of at.values()){
    assert(en(a,'target no design')&&valid(a,'file parent')&&validDate(a.date)&&a.target.trim()&&a.design.trim()&&/^T\d+$/.test(a.no));
    assert(a.reason===undefined||en(a,'reason'));
    if(a.parent)assert(at.get(a.parent)?.target===a.target&&Number(at.get(a.parent).no.slice(1))<Number(a.no.slice(1)));
    const key=JSON.stringify([a.target,norm(a.design)]),id=JSON.stringify([a.target,a.no]);
    assert(!numbers.has(id)&&(!designs.has(key)||designs.get(key)===a.file));numbers.add(id);designs.set(key,a.file);
  }
  for(const r of rp.values())assert(sa.has(r.sid)&&validDate(r.date)&&reportTypes.includes(r.type)&&valid(r,'file')&&r.file.trim()&&en(r,'note'));
  for(const s of sa.values()){
    assert(at.has(s.aid)&&validDate(s.created)&&valid(s,'label basis reviewDate')&&en(s,'name bench storage review')&&decisions.includes(s.review)&&s.name.trim());
    assert(!s.basis||rp.get(s.basis)?.sid===s.id);
    assert(!s.reviewDate||validDate(s.reviewDate));
    if(s.bench){
      const id=norm(s.bench);
      assert(id&&!registered.has(id)&&s.review===decisions[3]);registered.add(id);
    }
  }
  for(const j of jb.values()){
    assert(/^CL-\d{3,8}$/.test(j.id)&&en(j,'kind')&&j.kind.trim()&&validDate(j.date)&&en(j,'title plan protocol')&&j.title.trim()&&valid(j,'file'));
    assert(Array.isArray(j.parts)&&j.parts.length>0&&new Set(j.parts.map(p=>p.aid)).size===j.parts.length);
    assert(en(j,'common'));
    for(const p of j.parts){
      assert(at.has(p.aid)&&en(p,'note ref node')&&(p.confirmed===''||validDate(p.confirmed)));
      for(const r of index(p.locations).values())assert(en(r,'label where note')&&valid(r,'file')&&r.label.trim());
    }
    const positions=new Set();
    for(const r of index(j.rows).values()){
      assert(j.kind===GEL&&Number.isInteger(r.pos)&&r.pos>0&&r.pos<=999&&!positions.has(r.pos)&&en(r,'observation judgement ref'));
      assert(r.marker===true?r.sid===''&&!r.judgement&&!r.ref:r.marker===false&&!!part(j,sa.get(r.sid)?.aid));positions.add(r.pos);
    }
    assert(j.image===null||(j.kind===GEL&&typeof j.image==='string'&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(j.image)));
    assert(Array.isArray(j.links));
    for(const l of j.links){
      const src=jb.get(l.source);
      assert(src&&src!==j&&part(src,l.from)&&part(j,l.aid)&&valid(l,'snapshot version sid external')&&['Planned','Recorded'].includes(l.state)&&l.version===at.get(l.from)?.design);
      assert(!l.sid||sa.get(l.sid)?.aid===l.from);
    }
  }
  assert(Array.isArray(b.logs)&&b.logs.every(l=>validDate(l.day)&&valid(l,'time action object before after')));
  assert(Array.isArray(b.notes)&&b.notes.every(n=>validDate(n.date)&&en(n,'text')));
  verifyCitations(b);
  return b;
}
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
