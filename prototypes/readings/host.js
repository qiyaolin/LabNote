// Share the display mode only. Numeric entries and history remain in memory.
$$('[data-local]').forEach(el=>el.remove());
const lastView=()=>({rev:1,page:state.page,group:state.group,ratios:state.ratios});
let sent='';
function restore(snapshot){
  const view=snapshot?.privateContent?.readings;
  if(!view||view.rev!==1||!groups.includes(view.group)||!Object.hasOwn(sectionLabels,view.page)||
     typeof view.page!=='string'||typeof view.ratios!=='boolean')return;
  if(JSON.stringify(view)===sent||dirty||problem()||root.contains(document.activeElement))return;
  state.page=view.page;state.group=view.group;state.ratios=view.ratios;
  draw();
}
draw();restore(window.openai?.widgetState);
publish=()=>{
  if(!window.openai?.setWidgetState)return;
  const view=lastView();sent=JSON.stringify(view);
  window.openai.setWidgetState({modelContent:{view:view.page},privateContent:{readings:view}}).catch(()=>{});
};
window.addEventListener('openai:set_globals',e=>restore(e.detail?.globals?.widgetState));
if(globalThis.Tweak){
  const stage=$('.nr-stage');
  const style={size:40};
  stage.setAttribute('aria-label','样本工作表');
  const tweaks=new Tweak({container:stage,onChange:()=>root.style.setProperty('--nr-size',style.size+'px')});
  tweaks.addSlider(style,'size',{label:'输入框高度',min:36,max:52,step:2,unit:'px'});
}
