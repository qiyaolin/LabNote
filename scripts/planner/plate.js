const rows = 'ABCDEFGH'.split('');
const columns = Array.from({length:12},(_,i)=>String(i+1).padStart(2,'0'));
const wells = rows.flatMap(letter=>columns.map(col=>letter+col));

function plateMap(selected, mode, confirmed=[]) {
  const editing=mode==='select', canCheck=mode==='confirm';
  const chosen=new Set(selected),done=new Set(confirmed);
  const cell=well=>{
    const scheduled=chosen.has(well);
    const state=done.has(well)?'done':scheduled?'chosen':'';
    const text=editing?(scheduled?'已选择':'未选择'):(done.has(well)?'已确认':scheduled?'待确认':'不在范围内');
    const pressed=editing?scheduled:done.has(well);
    if(!editing&&(!canCheck||!scheduled))return `<span class="well ${state}" title="${well} · ${text}" aria-label="${well} · ${text}">${state==='done'?'✓':''}</span>`;
    return `<button class="well ${state}" type="button" data-act="${editing?'pick-well':'toggle-well'}" data-well="${well}"
      title="${well} · ${text}" aria-label="${editing?'选择':'确认'}孔 ${well}" aria-pressed="${pressed}">${pressed?'✓':''}</button>`;
  };
  return `<div class="plate-block">
    <div class="line plate-key">
      <span class="tools"><b class="swatch"></b>${editing?'可选':'本次未安排'}
        <b class="swatch chosen"></b>${editing?'已选择':'已安排'}${editing?'':'<b class="swatch done"></b>已确认'}</span>
      <strong>${editing?'已选 '+chosen.size+' 孔':done.size+' / '+chosen.size+' 孔已确认'}</strong>
    </div>
    <div class="plate-grid" role="group" aria-label="玻底 96 孔板">
      <span></span>${columns.map(c=>`<b>${c}</b>`).join('')}
      ${rows.map(letter=>`<b>${letter}</b>`+columns.map(c=>cell(letter+c)).join('')).join('')}
    </div>
    ${editing?`<div class="line plate-footer"><span>${chosen.size?wells.filter(w=>chosen.has(w)).join(' · '):'点选本次安排的孔'}</span>
      <button class="quiet" data-act="clear-wells" ${chosen.size?'':'disabled'}>清空选择</button></div>`:''}
    ${canCheck?'<small class="tip">点选已安排的孔以确认，保存现场记录后生效。</small>':''}
  </div>`;
}

function mapRows(p,itemRows,mode,day) {
  const well=new Map(p.subjects.map(s=>[s.id,s.well]));
  return plateMap(itemRows.map(r=>well.get(r.subject)), mode,
    itemRows.filter(r=>mode!=='original'&&r.doneDay&&(!day||r.doneDay<=day)).map(r=>well.get(r.subject)));
}
export {plateMap,mapRows};
