// A location ID is local to one job and one participant. Copy the source
// fields, including both arrays, so a later document edit cannot rewrite a citation.
function captureRow(book,source,from,id){
  const j=book.jobs.find(x=>x.id===(typeof source==='string'?source:source?.id));
  const a=book.attempts.find(x=>x.id===from);
  const r=j&&part(j,from)?.locations.find(x=>x.id===id);
  if(!a||!r)throw Error('找不到对应的来源档案或原始行。');
  const columns=[...(j.columns??[])];
  return {
    label:r.label,file:r.file||j.file,where:r.where,version:j.protocol,design:a.design,date:j.date,
    alias:r.alias??'',note:r.note,assessment:r.assessment??'',
    columns,values:r.values===undefined?columns.map(()=>''):[...r.values]
  };
}

function verifyCitations(book){
  const requireValid=ok=>{if(!ok)throw Error('文档位置、记录行引用或保存的引用内容无效。')};
  const text=v=>okText(v)&&english(v);
  const key=(...ids)=>JSON.stringify(ids);
  const designs=new Map(book.attempts.map(a=>[a.id,a.design]));
  const rows=new Set(),seen=new Set();
  const columns=xs=>Array.isArray(xs)&&xs.every(x=>text(x)&&x.trim());
  const values=(xs,cols)=>Array.isArray(xs)&&xs.length===cols.length&&xs.every(text);
  for(const j of book.jobs){
    const cols=j.columns===undefined?[]:j.columns;
    requireValid(columns(cols));
    for(const p of j.parts){
      requireValid(designs.has(p.aid));
      for(const r of p.locations){
        const k=key(j.id,p.aid,r.id);
        requireValid(!rows.has(k)&&okText(r.id)&&r.id.trim());
        rows.add(k);
        requireValid((r.alias===undefined||okText(r.alias))&&
          (r.assessment===undefined||text(r.assessment))&&
          (r.values===undefined||values(r.values,cols)));
      }
    }
  }
  for(const j of book.jobs){
    if(j.citations===undefined)continue;
    requireValid(Array.isArray(j.citations));
    for(const c of j.citations){
      requireValid(c&&['Planned','Recorded'].includes(c.state));
      const dest=key(j.id,c.aid,c.dest),src=key(c.source,c.from,c.id);
      const unique=key(dest,src,c.state);
      requireValid(rows.has(dest)&&rows.has(src)&&dest!==src&&!seen.has(unique));
      seen.add(unique);
      // Validate historical values against their own schema. The source file,
      // document version, location, headings and notes may all have changed.
      const s=c.capture;
      requireValid(s&&text(s.label)&&s.label.trim()&&okText(s.file)&&okText(s.alias)&&
        text(s.where)&&text(s.version)&&text(s.design)&&s.design===designs.get(c.from)&&
        validDate(s.date)&&text(s.note)&&text(s.assessment)&&
        columns(s.columns)&&values(s.values,s.columns));
    }
  }
  return true;
}

function printRowRefs(book,j,aid){
  const lines=[];
  const address=(job,owner,id)=>[job,owner,id].join(' / ');
  const field=(name,value)=>name+' · '+(value||'Not recorded');
  for(const other of book.jobs)for(const c of other.citations??[]){
    const outgoing=other.id===j.id&&c.aid===aid;
    const incoming=c.source===j.id&&c.from===aid;
    if(!outgoing&&!incoming)continue;
    const dest=address(other.id,c.aid,c.dest),src=address(c.source,c.from,c.id),s=c.capture;
    const snapshot=[
      field('Source date',s.date),field('Document version',s.version),field('Design version',s.design),
      field('File',s.file),field('Position',s.where),field('Label',s.label),field('Original label',s.alias),
      field('Observation',s.note),field('Assessment',s.assessment),
      ...s.columns.map((name,i)=>field(name,s.values[i]))
    ].join(' | ');
    if(outgoing)lines.push([dest,'References',src,c.state,snapshot].join(' | '));
    if(incoming)lines.push([src,'Referenced by',dest,c.state,snapshot].join(' | '));
  }
  return lines;
}
