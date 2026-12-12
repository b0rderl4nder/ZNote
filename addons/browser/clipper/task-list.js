import {captureSourceKey} from './vendor/capture-source.js';

export const liveTask = state => ['running','saving','queued','submitting'].includes(state);
const states={running:0,saving:0,queued:1,submitting:1,completed:2,failed:3,cancelled:4,stopped:4,unconfirmed:4,pending:4,removed:5};
export const taskOrder = (a,b) => (states[a.state]??4)-(states[b.state]??4)||b.activity-a.activity;
const recentOrder=(a,b)=>b.activity-a.activity;

export function captureRow(kind,job,prior={}) {
  return {...prior,
    key:job.id,jobId:job.id,kind,state:job.status,title:job.title||prior.title,source:job.source_url||prior.source,
    itemId:job.item_id||prior.itemId,progress:job.media_progress||prior.progress,collection_id:job.collection_id??prior.collection_id,
    image_mode:job.image_mode||prior.image_mode,
    message:job.message,activity:Date.parse(job.finished_at||job.last_attempt_at||job.created_at)||prior.activity||0,
    ...(job.connection?{remote:job.connection.remote,server:job.connection.server,routeKind:job.connection.kind}:{}),
    ...(job.retried_as?{retried:true}:{}),
  };
}

function workKey(row) {
  if (row.kind==='media' && row.resourceKind!=='work') return null;
  if (row.kind==='result'||!row.source) return null;
  const source=captureSourceKey(row.source);
  if (!source) return null;
  return JSON.stringify([row.kind,row.operation||'save',row.collection_id||null,row.image_mode||'group',source]);
}

function better(a,b) {
  if(liveTask(a.state)||liveTask(b.state))return taskOrder(a,b)<=0?a:b;
  if(a.state==='removed'||b.state==='removed')return taskOrder(a,b)<=0?a:b;
  return recentOrder(a,b)<=0?a:b;
}

export function taskFeed(rows) {
  const refs=new Map(), works=new Map();
  for (const row of rows) {
    if(row.retried)continue;
    const prior=refs.get(row.key);
    refs.set(row.key,prior?{...prior,...row}:row);
  }
  const items=new Set([...refs.values()].map(row=>row.itemId).filter(Boolean));
  const final=[];
  for (const row of refs.values()) {
    if(row.kind==='result'&&row.itemId&&items.has(row.itemId)
      &&[...refs.values()].some(other=>other!==row&&other.itemId===row.itemId))continue;
    const identity=workKey(row);
    if(!identity){final.push(row);continue;}
    const previous=works.get(identity);
    if(!previous){works.set(identity,row);continue;}
    const chosen=better(previous,row), other=chosen===row?previous:row;
    works.set(identity,{...chosen,sourceTitle:chosen.sourceTitle||other.sourceTitle,thumbnail:chosen.thumbnail||other.thumbnail,
      copies:(previous.copies||1)+1});
  }
  return final.concat([...works.values()]).sort((a,b)=>{
    const one=liveTask(a.state)?states[a.state]:a.state==='removed'?3:2;
    const two=liveTask(b.state)?states[b.state]:b.state==='removed'?3:2;
    return one-two||recentOrder(a,b);
  });
}
