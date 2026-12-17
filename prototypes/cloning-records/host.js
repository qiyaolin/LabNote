// Restore UI choices only. No names, laboratory entries, file references or images leave the page.
function restoreView(snapshot){
  const x=snapshot?.privateContent?.view;
  if(!x||x.rev!==2||!['day','work','files','brief','compare'].includes(x.page))return;
  page=x.page;
  if(validDate(x.day))day=x.day;
  if(findJob(x.job))jobID=x.job;
  if(attempt(x.aid))aid=x.aid;
  if(typeof x.entry==='string'&&/^[A-Za-z0-9-]{1,40}$/.test(x.entry))selectedEntry=x.entry;
  
  if(['plan','actual'].includes(x.mode))mode=x.mode;
}
restoreView(window.openai?.widgetState);
window.addEventListener('openai:set_globals',ev=>{
  const s=ev.detail?.globals?.widgetState;
  if(!s?.privateContent?.view||panel||dirty||JSON.stringify(s.privateContent.view)===lastSaved)return;
  restoreView(s);draw();
});
let lastSaved='';
persist=()=>{
  if(!window.openai?.setWidgetState)return;
  const view={rev:2,page,day,mode,aid,job:jobID,entry:selectedEntry};
  lastSaved=JSON.stringify(view);
  window.openai.setWidgetState({modelContent:{view:page,mode},privateContent:{view}}).catch(()=>{});
};
