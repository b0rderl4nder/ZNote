import {taskTitle} from './task-metadata.js';

const active = state => ['submitting','queued','running','saving'].includes(state);
const terminal = state => ['completed','failed','cancelled','stopped'].includes(state);
const stateOf = row => row.status === 'complete' ? 'completed' : row.state || row.status;
const keyOf = row => row.jobId || row.id || row.key;
const notificationWindow = 5 * 60_000;
const clockTolerance = 30_000;
const isRecent = (time, now) => Number.isFinite(time) && time >= now - notificationWindow && time <= now + clockTolerance;

function isNewCaptureResult(row, previous, now) {
  const activeAttempts = previous.filter(before => active(stateOf(before)) &&
    (before.attempt == null || row.attempt == null || before.attempt === row.attempt));
  return activeAttempts.some(before => {
    if (row.finishedAt != null) return isRecent(row.finishedAt, now) &&
      (!before.activeObservedAt || row.finishedAt >= before.activeObservedAt - clockTolerance);
    // The remote inbox returns an attempt number without a finish time.
    return row.remote && row.attempt != null && row.attempt === before.attempt && isRecent(before.activeObservedAt, now);
  });
}

async function alertResult(row, id) {
  const state=stateOf(row), ok=state==='completed';
  const action=row.action==='download'?'下载':'采集';
  const status=state==='cancelled'||state==='stopped'?'已停止':ok?'完成':'失败';
  const title=taskTitle(row.title)||taskTitle(row.sourceTitle);
  const {saved,expected}=row.progress||{};
  const detail=[title,row.message,expected>0?saved+' / '+expected:null].filter(Boolean).join('\n');
  await chrome.notifications.create('znote-task-'+id,{
    type:'basic',title:'ZNote · '+action+status,message:detail.slice(0,245)||action+status,
    iconUrl:chrome.runtime.getURL('icons/icon-128.png'),silent:true,
  });
}

export function announceFinishedTasks(changes) {
  if (!chrome.notifications) return;
  const now = Date.now();
  const seen=new Set();
  for (const change of [changes.captureReceipts,changes.mediaHistory]) {
    if(!change?.newValue)continue;
    const media=change===changes.mediaHistory;
    const old=new Map();
    for(const row of change.oldValue||[]){
      const id=keyOf(row);
      if(!old.has(id))old.set(id,[]);
      old.get(id).push(row);
    }
    for(const row of change.newValue) {
      const id=keyOf(row), next=stateOf(row);
      if(!id||seen.has(id)||!terminal(next))continue;
      const previous=old.get(id)||old.get(row.key)||[];
      if(previous.some(before=>stateOf(before)===next&&(media||
          (row.finishedAt!=null?before.finishedAt===row.finishedAt:before.attempt===row.attempt))))continue;
      if(media?!isRecent(row.updated,now):!isNewCaptureResult(row,previous,now))continue;
      seen.add(id);
      void alertResult(row,id).catch(()=>{});
    }
  }
}
