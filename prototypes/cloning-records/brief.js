// A date-specific index. Only dated confirmations carry notes into the daily record.
function briefSections(d){
  const sections = [
    "Today's Plan", "Work Completed", "Observations & Deviations",
    "Data & Attachments", "Pending Tasks", "Plan for Tomorrow"
  ].map(title => ({title, lines: []}));
  const [plan, done, notes, data, pending, next] = sections.map(s => s.lines);
  const tomorrow = shiftDate(d, 1);
  const join = (...fields) => fields.filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
  const members = parts => parts.map(p => tag(p.aid)).join(' / ');
  const sampleName = sid => {
    const s = sample(sid);
    return join(s?.name, s?.label !== s?.name && s?.label, sid);
  };

  for(const a of db.attempts){
    if(a.date === d && a.file) data.push(join(tag(a.id), 'Design file', a.file));
  }
  for(const job of db.jobs){
    const title = join(job.id, job.title);
    const planned = 'Planned ' + job.date;
    const confirmed = job.parts.filter(p => p.confirmed === d);
    // A later confirmation cannot close an earlier day's open item retroactively.
    const open = job.parts.filter(p => !p.confirmed || p.confirmed > d);
    if(job.date === d) plan.push(join(title, job.protocol, members(job.parts)));
    if(confirmed.length){
      done.push(join(title, planned, confirmed.length + ' of ' + job.parts.length +
        ' confirmed on ' + d, members(confirmed)));
    }
    if(open.length && job.date <= d){
      pending.push(join(title, planned, job.date < d && 'Overdue', 'Unconfirmed', members(open)));
    }
    if(open.length && job.date === tomorrow){
      next.push(join(title, planned, members(open)));
    }

    // One file per job. Each archive's lane index contains its own samples and the markers.
    const indexed = job.date === d ? job.parts : confirmed;
    if(!indexed.length) continue;
    if(job.file) data.push(join(title, job.file));
    if(job.common&&confirmed.length)notes.push(join(job.id,'Shared note',job.common));
    for(const p of indexed){
      const owner = join(job.id, tag(p.aid),p.node);
      for(const item of p.locations)data.push(join(owner,item.file,rowText(job,item,false)));
      for(const c of (job.citations||[]).filter(c=>c.aid===p.aid)){
        const x=c.capture;
        data.push(join(owner,c.dest,c.state+' reference',c.source,tag(c.from),c.id,x.label,x.alias,x.file,x.where,x.version));
      }
      const rows = job.rows?.length ? partRows(job, p.aid).slice().sort((a,b) => a.pos - b.pos) : [];
      const lane = r => 'Lane ' + r.pos + ' (' + (r.marker ? 'Marker' : sampleName(r.sid)) + ')';
      if(rows.length || p.ref){
        const index = rows.map(r => join(lane(r), r.ref && 'Lane reference · ' + r.ref));
        data.push(join(owner, index.join(', '), p.ref && 'Group reference · ' + p.ref));
      }
      if(p.confirmed !== d) continue;
      if(p.note) notes.push(join(owner, p.note));
      for(const item of p.locations)if(item.note||item.assessment)notes.push(join(owner,item.id,item.label,item.note,item.assessment&&'Owner interpretation · '+item.assessment));
      for(const r of rows){
        if(!r.observation && !r.judgement) continue;
        notes.push(join(owner, lane(r),
          r.observation && 'Observation · ' + r.observation,
          r.judgement && 'Recorded assessment · ' + r.judgement));
      }
    }
  }
  for(const report of db.reports){
    if(report.date !== d) continue;
    const s = sample(report.sid);
    const key = join(s && tag(s.aid), sampleName(report.sid), report.type, report.id);
    data.push(join(key, report.file));
    if(report.note) notes.push(join(key, report.note));
  }
  return sections;
}
