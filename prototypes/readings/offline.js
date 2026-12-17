local=true;
let pendingBook=null, readID=0;
const uploader=$('input[type=file]');
function downloadFile(name,text,type){
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([text],{type}));
  link.download=name;link.href=url;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function replaceBook(){
  if(!pendingBook)return;
  book=pendingBook;pendingBook=null;dirty=false;downloadRevision=-1;undoIndex=-1;
  $('[data-replace]').hidden=true;
  state.group='all';state.ratios=false;
  cursor=(book.rows.find(r=>!r.c)||book.rows[0]).id;
  renderInputs();go('entry');
  tell('已打开本机副本。');
}
uploader.addEventListener('change',async()=>{
  const file=uploader.files?.[0];
  uploader.value='';
  if(!file)return;
  const current=++readID;
  pendingBook=null;$('[data-replace]').hidden=true;
  try{
    if(file.size>1024*1024) throw new Error('仅支持小于 1 MB 的读数副本。');
    const contents=await file.text();
    if(current!==readID)return;
    const loaded=Readings.validate(JSON.parse(contents));
    if(problem()) {blockInvalid();return}
    pendingBook=loaded;
    if(dirty||document.activeElement?.matches('#ln-readings input[data-id]')){
      $('[data-replace]').hidden=false;
      return;
    }
    replaceBook();
  }catch(err){
    if(current===readID)warn((err instanceof SyntaxError?'无法读取该文件。':err.message)+' 当前记录未变动。');
  }
});
localAction=action=>{
  if(action==='save'){
    downloadFile('ND-015-'+book.date+'.readings.json',JSON.stringify(book,null,2),'application/json');
    // Browser downloads are requests, not evidence that the file was saved.
    // Keep the replacement and unload guards until another copy is opened.
    downloadRevision=book.log.length;
    progress();tell('已请求下载含修改历史的副本，请在下载目录中核对。');
  }else if(action==='open') uploader.click();
  else if(action==='cancel'){
    pendingBook=null;$('[data-replace]').hidden=true;
  }else if(action==='replace') replaceBook();
  else if(action==='text'){
    downloadFile('ND-015-'+book.date+'-draft.txt',Readings.draft(book),'text/plain;charset=utf-8');
    tell('已请求下载英文草稿。');
  }
};
window.addEventListener('beforeunload',event=>{
  if(dirty||problem()||$$('input[data-id]').some(el=>el.value!==find(el.dataset.id)[el.dataset.key])){
    event.preventDefault();event.returnValue='';
  }
});
draw();
