import {inspector} from './calculation.js';

const $=id=>document.getElementById(id);
const MAX_ROWS=500, MAX_COLS=52, MAX_SHEETS=24;
const column=col=>(col>=26?'A':'')+String.fromCharCode(65+col%26);
const address=a=>column(a.col)+(a.row+1);
const same=(a,b)=>a.sheet===b.sheet&&a.col===b.col&&a.row===b.row;
const blank=()=>[{name:'Sheet1',cells:[]}];
const opts={licenseKey:'gpl-v3',maxRows:MAX_ROWS,maxColumns:MAX_COLS,precisionRounding:14,undoLimit:80};
const sample=[
  {name:'Budget',cells:[['Item','Planned','Actual','Balance'],['Books','150','85.50','=B2-C2'],
    ['Travel','220',null,'=B3-C3'],['Printing','40','0.00','=B4-C4'],
    ['Total','=SUM(B2:B4)','=SUM(C2:C4)','=SUM(D2:D4)']]},
  {name:'Summary',cells:[['Category','Total'],['Planned','=Budget!B5'],['Actual','=Budget!C5'],['Balance','=Budget!D5']]}
];

export function workbook(changed,notify){
  const table=$('matrix').querySelector('table'), fx=$('formula');
  const root=$('workbook');
  let hf,inspect,active,selected,end,editing=false,rows,cols,sheets=[];
  const at=(row,col)=>({sheet:active,row,col});
  const currentCell=()=>table.rows[selected.row+1]?.cells[selected.col+1];
  const point=cell=>at(cell.parentElement.rowIndex-1,cell.cellIndex-1);
  const raw=a=>String(hf.getCellSerialized(a)??'');
  const tabIds=()=>hf.getSheetNames().map(n=>hf.getSheetId(n));
  const range=()=>({
    start:at(Math.min(selected.row,end.row),Math.min(selected.col,end.col)),
    end:at(Math.max(selected.row,end.row),Math.max(selected.col,end.col))
  });
  function load(data,stay=false){
    const previous=stay&&hf?hf.getSheetName(active):null;
    const book=data?.length?data:blank();
    const next=window.HyperFormula.buildFromSheets(Object.fromEntries(book.map(t=>[t.name,t.cells])),opts);
    hf?.destroy();
    hf=next;
    sheets=data||[];
    active=previous&&hf.doesSheetExist(previous)?hf.getSheetId(previous):tabIds()[0];
    if(!previous||!hf.doesSheetExist(previous))selected=at(0,0);
    selected={...selected,sheet:active};
    editing=false;
    end=selected;
    rows=20; cols=10;
    render();
  }
  function serialize(){
    sheets=hf.getSheetNames().map(name=>{
      const data=hf.getSheetSerialized(hf.getSheetId(name));
      const cells=data.map(line=>{
        const values=line.map(v=>v==null?null:String(v));
        while(values.length&&values.at(-1)==null)values.pop();
        return values;
      });
      while(cells.length&&!cells.at(-1).length)cells.pop();
      return {name,cells};
    });
  }
  function message(error){
    notify(error instanceof Error?'无法应用本次修改，请检查表名、单元格范围和输入内容。':String(error));
  }
  function safe(job){
    try{return job();}catch(error){message(error);return false;}
  }
  function historyButtons(){
    $('undo-sheet').disabled=!hf.isThereSomethingToUndo();
    $('redo-sheet').disabled=!hf.isThereSomethingToRedo();
    $('remove-sheet').disabled=hf.countSheets()<=1;
    $('add-sheet').disabled=hf.countSheets()>=MAX_SHEETS;
    $('more-rows').disabled=rows>=MAX_ROWS;
    $('more-cols').disabled=cols>=MAX_COLS;
  }
  function render(){
    inspect=inspector(hf);
    const dims=hf.getSheetDimensions(active);
    rows=Math.min(MAX_ROWS,Math.max(rows,dims.height,selected.row+1));
    cols=Math.min(MAX_COLS,Math.max(cols,dims.width,selected.col+1));
    const tabs=$('tabs');
    tabs.replaceChildren();
    for(const id of tabIds()){
      const tab=document.createElement('button');
      tab.type='button';
      tab.dataset.sheet=id;
      tab.setAttribute('aria-pressed',String(id===active));
      tab.textContent=hf.getSheetName(id);
      tabs.append(tab);
    }
    const header='<tr><th></th>'+Array.from({length:cols},(_,i)=>'<th scope="col">'+column(i)+'</th>').join('')+'</tr>';
    const body=Array.from({length:rows},(_,r)=>'<tr><th scope="row">'+(r+1)+'</th>'+
      Array.from({length:cols},(_,c)=>'<td tabindex="-1" data-cell="'+address(at(r,c))+'"></td>').join('')+'</tr>').join('');
    table.innerHTML='<thead>'+header+'</thead><tbody>'+body+'</tbody>';
    for(const cell of table.querySelectorAll('td')){
      const a=point(cell);
      const result=inspect(a);
      cell.textContent=result.text;
      cell.dataset.kind=result.kind;
      if(hf.getCellFormula(a))cell.classList.add('formula');
      if(result.text)cell.title=result.text;
    }
    historyButtons();
    paintSelection();
  }
  function paintSelection(){
    for(const el of table.querySelectorAll('.selected,.range,.pointing'))
      el.classList.remove('selected','range','pointing');
    if(editing)return;
    const cell=currentCell();
    if(!cell)return;
    const rect=range();
    if(!same(selected,end)){
      for(let row=rect.start.row;row<=rect.end.row;row++)
        for(let col=rect.start.col;col<=rect.end.col;col++)table.rows[row+1].cells[col+1].classList.add('range');
    }
    cell.classList.add('selected');
    table.querySelector('td[tabindex="0"]')?.setAttribute('tabindex','-1');
    cell.tabIndex=0;
    table.rows[selected.row+1].cells[0].classList.add('pointing');
    table.rows[0].cells[selected.col+1].classList.add('pointing');
    $('address').textContent=address(selected);
    fx.value=raw(selected);
    const info=$('cell-info'), result=inspect(selected);
    info.replaceChildren();
    const ids=tabIds();
    const precedents=hf.getCellPrecedents(selected).filter(ref=>ids.includes((ref.start||ref).sheet));
    $('fill-down').disabled=rect.start.row===rect.end.row;
    if(result.missing){
      const jump=document.createElement('button');
      jump.type='button';
      jump.textContent='待填写 '+hf.simpleCellAddressToString(result.missing,selected.sheet)+' ↗';
      jump.onclick=()=>go(result.missing);
      info.append(jump);
    }else if(result.kind==='error'){
      info.textContent='公式错误 · '+result.text;
    }else if(result.kind==='text'&&/^[+-]?[\d.,]*,\d[\d.,]*$/.test(result.text.trim())){
      info.textContent='含逗号的输入按文字保存。输入数值请去掉千位分隔符，用小数点表示小数。';
    }else if(hf.getCellFormula(selected)){
      info.textContent='结果 '+result.text;
    }else{
      info.textContent='直接输入或粘贴表格 · 双击编辑 · Ctrl + S 保存';
    }
    if(precedents.length){
      const labels=precedents.slice(0,5).map(p=>{
        if(!p.start)return hf.simpleCellAddressToString(p,selected.sheet);
        const start=hf.simpleCellAddressToString(p.start,selected.sheet);
        if(!Number.isFinite(p.end.row))return start.replace(/\d+$/,'')+':'+column(p.end.col);
        if(!Number.isFinite(p.end.col))return start.replace(/[A-Z]+(\d+)$/,'$1')+':'+(p.end.row+1);
        return start+':'+address(p.end);
      });
      info.append('　引用 '+[...new Set(labels)].join('、')+(precedents.length>5?' …':''));
    }
  }
  function focusCell(){
    const cell=currentCell();
    if(!cell)return;
    cell.focus({preventScroll:true});
    cell.scrollIntoView({block:'nearest',inline:'nearest'});
    const frame=$('matrix').getBoundingClientRect(), box=cell.getBoundingClientRect();
    if(box.top<frame.top+35)$('matrix').scrollTop-=35;
    if(box.left<frame.left+42)$('matrix').scrollLeft-=42;
  }
  function go(a,extend=false){
    const previous=active;
    active=a.sheet;
    const dest=at(Math.max(0,Math.min(a.row,MAX_ROWS-1)),Math.max(0,Math.min(a.col,MAX_COLS-1)));
    if(!extend)selected=dest;
    end=dest;
    const expand=dest.col>=cols||dest.row>=rows;
    if(expand){cols=Math.max(cols,dest.col+1);rows=Math.max(rows,dest.row+1);}
    if(previous!==active||expand)render();else paintSelection();
    focusCell();
  }
  function commit(){
    if(!editing)return true;
    return safe(()=>{
      const value=fx.value;
      if(value!==raw(selected))hf.setCellContents(selected,value===''?null:value);
      editing=false;
      active=selected.sheet;
      end=selected;
      serialize();
      render();
      changed();
      return true;
    });
  }
  function update(action){
    if(!commit())return;
    safe(()=>{
      action();
      if(!tabIds().includes(active))active=tabIds()[0];
      selected={...selected,sheet:active};
      end=selected;
      serialize();
      render();
      changed();
    });
  }
  function begin(value){
    editing=true;
    $('fill-down').disabled=true;
    fx.value=value;
    fx.focus();
    fx.setSelectionRange(value.length,value.length);
    changed();
  }
  function picking(){
    return editing&&fx.value.startsWith('=')&&/[=+*\/^&:,(<>;-]\s*$/.test(fx.value.slice(0,fx.selectionStart));
  }
  fx.oninput=()=>{editing=true;$('fill-down').disabled=true;changed();};
  fx.onkeydown=e=>{
    if(e.key==='Escape'){
      e.preventDefault();
      editing=false;
      active=selected.sheet;
      render();changed();focusCell();
    }
    if(e.key==='Enter'||e.key==='Tab'){
      e.preventDefault();
      if(!commit())return;
      const step=e.shiftKey?-1:1;
      go(at(selected.row+(e.key==='Enter'?step:0),selected.col+(e.key==='Tab'?step:0)));
    }
  };
  $('enter-cell').onclick=()=>{if(commit())focusCell();};
  table.onclick=e=>{
    const cell=e.target.closest('td');
    if(!cell)return;
    const a=point(cell);
    if(picking()){
      const label=hf.simpleCellAddressToString(a,selected.sheet);
      fx.setRangeText(label,fx.selectionStart,fx.selectionEnd,'end');
      fx.focus();
      return;
    }
    if(commit())go(a,e.shiftKey&&a.sheet===selected.sheet);
  };
  table.ondblclick=e=>{if(e.target.closest('td'))begin(raw(selected));};
  table.onkeydown=e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;
    const directions={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1],Enter:[e.shiftKey?-1:1,0],Tab:[0,e.shiftKey?-1:1]};
    const dir=directions[e.key];
    if(dir){
      const extend=e.shiftKey&&e.key.startsWith('Arrow');
      const base=extend?end:selected;
      go(at(base.row+dir[0],base.col+dir[1]),extend);
    }else if(e.key==='F2')begin(raw(selected));
    else if(e.key==='Delete'||e.key==='Backspace'){
      const rect=range();
      update(()=>hf.setCellContents(rect.start,Array.from({length:rect.end.row-rect.start.row+1},
        ()=>Array(rect.end.col-rect.start.col+1).fill(null))));
      focusCell();
    }else if(e.key.length===1)begin(e.key);
    else return;
    e.preventDefault();
  };
  table.oncopy=e=>{
    const rect=range();
    const lines=[];
    for(let row=rect.start.row;row<=rect.end.row;row++){
      const cells=[];
      for(let col=rect.start.col;col<=rect.end.col;col++)cells.push(raw(at(row,col)));
      lines.push(cells.join('\t'));
    }
    e.clipboardData.setData('text/plain',lines.join('\n'));
    e.preventDefault();
  };
  table.onpaste=e=>{
    e.preventDefault();
    const cells=e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n').replace(/\n$/,'')
      .split('\n').map(line=>line.split('\t').map(v=>v===''?null:v));
    if(cells.length+selected.row>MAX_ROWS||cells.some(line=>line.length+selected.col>MAX_COLS||line.some(v=>v?.length>8192))){
      notify('粘贴范围超出限制。每张表最多 500 行、52 列，每格最多 8192 个字符。');
      return;
    }
    update(()=>hf.setCellContents(selected,cells));
    focusCell();
  };
  $('tabs').onclick=e=>{
    const tab=e.target.closest('[data-sheet]');
    if(!tab)return;
    const id=Number(tab.dataset.sheet);
    if(picking()){
      active=id;
      render();
      fx.focus();
    }else if(commit())go({sheet:id,row:0,col:0});
  };
  $('add-sheet').onclick=()=>update(()=>{
    let n=1;
    while(hf.doesSheetExist('Sheet'+n))n++;
    const name=hf.addSheet('Sheet'+n);
    active=hf.getSheetId(name);
    selected=at(0,0);
  });
  $('rename-sheet').onclick=()=>{
    if(!commit())return;
    const previous=hf.getSheetName(active);
    const name=prompt('输入新表名，工作簿内的引用将同步更新。',previous)?.trim();
    if(name==null||name===previous)return;
    if(!name||name.length>31||/[\[\]:*?/\\]/.test(name)||name.startsWith("'")||name.endsWith("'")||hf.doesSheetExist(name)){
      notify('表名需唯一，长度为 1 至 31 个字符，不能含有 [ ] : * ? / 或反斜线。');return;
    }
    update(()=>hf.renameSheet(active,name));
  };
  $('remove-sheet').onclick=()=>{
    if(!commit()||!confirm('删除当前工作表？引用该表的公式会失去来源。保存前可撤销。'))return;
    update(()=>{hf.removeSheet(active);active=tabIds()[0];selected=at(0,0);});
  };
  $('undo-sheet').onclick=()=>update(()=>hf.undo());
  $('redo-sheet').onclick=()=>update(()=>hf.redo());
  $('fill-down').onclick=()=>{
    const {start,end}=range();
    if(start.row>=end.row)return;
    const source={start,end:{...end,row:start.row}};
    const dest={start:{...start,row:start.row+1},end};
    update(()=>hf.setCellContents(dest.start,hf.getFillRangeData(source,dest)));
    focusCell();
  };
  root.onkeydown=e=>{
    if(!(e.ctrlKey||e.metaKey)||e.target===fx)return;
    const key=e.key.toLowerCase();
    if(key==='d'){
      e.preventDefault();
      $('fill-down').click();
    }else if(key==='z'||key==='y'){
      e.preventDefault();
      $(key==='y'||e.shiftKey?'redo-sheet':'undo-sheet').click();
    }
  };
  $('more-rows').onclick=()=>{if(commit())go(at(Math.min(rows+9,MAX_ROWS-1),selected.col));};
  $('more-cols').onclick=()=>{if(commit())go(at(selected.row,Math.min(cols+3,MAX_COLS-1)));};
  $('help').onclick=()=>{$('tips').hidden=!$('tips').hidden;};
  function showSample(){
    load(structuredClone(sample));
    go(at(2,2));
  }
  return {load,commit,showSample,data:()=>sheets,pending:()=>editing};
}

