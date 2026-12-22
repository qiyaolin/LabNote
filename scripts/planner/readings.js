// A prior record, an entry made on site and a completion are independent facts.
import {h} from './html.js';

function state(row,unit,mode,day) {
  const visible=mode!=='original' && (mode!=='execute'||row.valueDay<=day);
  const actual=visible && row.value?.trim();
  const known=row.known?.trim();
  const value=actual||known;
  if(unit && value && !/^[+-]?(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)$/.test(value))
    return {kind:'invalid',text:'请核对数字'};
  if(actual)return {kind:'entered',text:actual+(unit?' '+unit:'')+' · '+row.valueDay};
  if(row.repeat)return {kind:'repeat',text:'待重测'};
  if(known)return {kind:'known',text:'已有记录 '+known+' '+unit};
  return {kind:'empty',text:'待填写'};
}

export function linkedValue(p,item,r,mode,day,templates) {
  if(!item.link)return '';
  const source=p.items.find(i=>i.id===item.link);
  const origin=source?.rows.find(o=>o.subject===r.subject);
  if(!origin)return '<small>引用来源缺失</small>';
  const unit=templates?templates.find(t=>t.id===source.template).unit:source.unit;
  const result=state(origin,unit,mode,day);
  return `<small class="linked">引用 <span data-read-title="${source.id}">${h(source.title)}</span> · <span data-read="${source.id}" data-for="${r.subject}" data-kind="${result.kind}">${h(result.text)}</span></small>`;
}

export function tally(rows,unit,mode,day) {
  const count={known:0,entered:0,repeat:0,empty:0,invalid:0};
  for(const r of rows)count[state(r,unit,mode,day).kind]++;
  const labels={known:'已有',entered:'现场录入',repeat:'待重测',empty:'待填写',invalid:'需核对'};
  return `<strong>可引用读数 ${count.known+count.entered} / ${rows.length}</strong>`+
    Object.keys(labels).filter(k=>count[k]).map(k=>`<span data-kind="${k}">${labels[k]} ${count[k]}</span>`).join('');
}

export function refreshReadings(sheet,item,unit,row,day) {
  const mode=day?'execute':'original';
  let rows=item.rows;
  if(day){
    // Include all unsaved edits on this sheet, leaving the saved plan unchanged.
    const entries=new Map([...sheet.querySelectorAll('[data-field=value]:enabled')].map(input=>
      [input.closest('[data-sub]').dataset.sub,input.value]));
    rows=rows.filter(r=>r.day===day).map(r=>entries.has(r.subject)?
      {...r,value:entries.get(r.subject),valueDay:r.valueDay||day}:r);
    row=rows.find(r=>r.subject===row.subject);
  }
  const result=state(row,unit,mode,day);
  for(const target of document.querySelectorAll(`[data-read="${item.id}"][data-for="${row.subject}"]`)){
    target.dataset.kind=result.kind;
    target.textContent=result.text;
  }
  if(unit)sheet.querySelector('.reading-tally').innerHTML=tally(rows,unit,mode,day);
}
