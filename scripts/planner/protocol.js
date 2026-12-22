const uid = prefix=>prefix+'-'+crypto.randomUUID().slice(0,8);
const subject = (name='',source='')=>({id:uid('S'),name,source});
const row = (s,date)=>({subject:s.id,day:date,repeat:false});

function moduleFor(t,autoInclude=true) {
  return {id:uid('M'),template:t.id,title:t.title,notes:'',autoInclude,link:null};
}

function sheetFor(t,subjects,date,autoInclude) {
  return {...moduleFor(t,autoInclude),id:uid('W'),defaultDay:date,rows:autoInclude?subjects.map(s=>row(s,date)):[]};
}

// Published links point to earlier definitions. Walk backwards once to include
// shared sources exactly once, then instantiate in the template's own order.
export function includedModules(modules,selected){
  const ids=new Set(selected);
  for(let i=modules.length-1;i>=0;i--){
    const m=modules[i];
    if(ids.has(m.id)&&m.link)ids.add(m.link);
  }
  const included=modules.filter(m=>ids.has(m.id));
  if(ids.size!==included.length)throw new Error('未找到所选模块或其引用来源。');
  return included;
}

export function appendModules(plan,protocol,selected){
  const modules=includedModules(protocol.modules,selected);
  if(!modules.length)throw new Error('请先选择需要的模块。');
  if(!('plate' in plan)&&modules.some(m=>m.template==='imaging'))
    throw new Error('所选模板与计划类型不一致。');
  if(plan.items.length+modules.length>200)throw new Error('每份计划最多 200 张工作表。');
  const next=startPlan({...protocol,modules},null,'plate' in plan,plan.subjects);
  if(!plan.protocol&&!plan.items.length&&modules.length===protocol.modules.length)
    plan.protocol=next.protocol;
  plan.items.push(...next.items);
}

// Copy only the layout, never the previous plan's dates, data or completion.
function startPlan(protocol,date,plate=false,targets) {
  const ids=new Map(protocol.modules.map(m=>[m.id,uid('W')]));
  plate=plate||protocol.modules.some(m=>m.template==='imaging');
  const subjects=targets??(plate?[]:[subject()]);
  const items=protocol.modules.map(m=>{
    const item={...m,id:ids.get(m.id),link:m.link?ids.get(m.link):null,defaultDay:date,
      rows:m.autoInclude?subjects.map(s=>row(s,date)):[]};
    if(protocol.version)item.origin={id:protocol.id,title:protocol.title,version:protocol.version,
      module:m.id,moduleTitle:m.title};
    return item;
  });
  const p={id:uid('P'),title:'',subjects,items};
  if(plate)p.plate='';
  if(protocol.version)p.protocol={id:protocol.id,title:protocol.title,version:protocol.version};
  syncMembers(p);
  return p;
}

function addSubject(p,s) {
  p.subjects.push(s);
  for(const item of p.items) {
    if(!item.link&&item.autoInclude)item.rows.push(row(s,item.defaultDay));
  }
}
function dropSubject(p,id) {
  p.subjects=p.subjects.filter(s=>s.id!==id);
  for(const item of p.items)item.rows=item.rows.filter(r=>r.subject!==id);
}
function syncMembers(p) {
  const earlier=new Map();
  for(const item of p.items){
    if(item.link){
      const previous=new Map(item.rows.map(r=>[r.subject,r]));
      const source=earlier.get(item.link);
      if(!source)throw new Error('请先选择位于本表之前的来源。');
      item.rows=source.rows.map(r=>previous.get(r.subject)||
        {subject:r.subject,day:item.defaultDay,repeat:false});
    }
    earlier.set(item.id,item);
  }
}
function setLink(item,id) {
  item.link=id||null;
  item.autoInclude=false;
}
function moveModule(items,index,offset) {
  const next=items[index+offset], current=items[index];
  if(!next)return;
  if(current.link===next.id||next.link===current.id)throw new Error('来源必须排在引用它的工作表之前。');
  items.splice(index+offset,0,...items.splice(index,1));
}
function canRemove(items,id) {
  if(items.some(i=>i.link===id))throw new Error('其他工作表正在引用这一项。请先更改引用来源。');
}
function currentText(p,item,rows=item.rows) {
  const names=new Map(p.subjects.map(s=>[s.id,s.name]));
  return item.notes.replaceAll('{subjects}',()=>rows.map(r=>names.get(r.subject)||'未命名').join(', '));
}
export {uid,subject,row,moduleFor,sheetFor,startPlan,addSubject,dropSubject,syncMembers,setLink,moveModule,canRemove,currentText};
