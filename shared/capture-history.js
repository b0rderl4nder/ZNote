// The initial snapshot is paged by immutable ID. Changes during that read
// are reconciled against its first revision, including records removed mid-read.
export function captureHistoryReader(){
  let cached,version,scope;
  return async function read(request,source=''){
    const base='/api/captures?history=true&limit=150';
    const first=await request(base+(scope===source&&version?'&since='+encodeURIComponent(version):''));
    if(!first.version)return first; // Older servers return the entire history.
    let rows;
    if(first.delta){
      if(!first.jobs.length&&!first.removed.length)return {jobs:cached};
      rows=new Map(cached.map(job=>[job.id,job]));
      for(const id of first.removed)rows.delete(id);
    }else rows=new Map();
    let page=first;
    for(;;){
      for(const job of page.jobs)rows.set(job.id,job);
      if(!page.next)break;
      const after=page.next;
      page=await request(base+'&after='+encodeURIComponent(after));
      if(page.next&&page.next<=after)throw Error('采集记录分页异常，请刷新重试');
    }
    const active=job=>Number(['queued','running'].includes(job.status));
    const date=job=>Date.parse(job.finished_at||job.last_attempt_at||job.created_at)||0;
    cached=[...rows.values()].sort((a,b)=>active(b)-active(a)||date(b)-date(a));
    version=first.version;scope=source;
    return {jobs:cached};
  };
}
