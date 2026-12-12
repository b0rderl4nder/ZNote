import { api } from './client.js';
import { capturePending, captureSnapshot, listCaptureReceipts, updateCaptureReceipt } from './capture-receipts.js';
import {announceFinishedTasks} from './capture-feedback.js';
import {taskFeed,liveTask} from './task-list.js';

const alarm = 'znote-capture-progress';
let refreshing;

export async function updateCaptureBadge() {
  const rows = await listCaptureReceipts();
  const media = Object.values((await chrome.storage.session.get('mediaTasks')).mediaTasks || {});
  const pending = rows.filter(row => capturePending(row.state));
  if (pending.length) {
    if (!await chrome.alarms.get(alarm)) await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
  } else {
    await chrome.alarms.clear(alarm);
  }
  const feed=taskFeed([
    ...pending.map(row=>({...row,key:row.jobId||row.key,activity:row.created_at||0})),
    ...media.map(row=>({...row,key:row.id,kind:'media',state:row.status,operation:row.action,activity:row.updated||0})),
  ]);
  const count = feed.filter(row=>liveTask(row.state)).length;
  if (count) {
    await chrome.action.setBadgeBackgroundColor({ color: '#5865ce' });
    await chrome.action.setBadgeText({ text: count > 99 ? '99+' : String(count) });
    return;
  }
  const latest = [...rows, ...media.map(row => ({state:row.status==='complete'?'completed':row.status,checkedAt:row.updated}))]
    .filter(row => row.checkedAt && ['completed', 'failed', 'cancelled'].includes(row.state))
    .sort((a,b) => b.checkedAt-a.checkedAt)[0];
  if (!latest || Date.now() - latest.checkedAt > 10 * 60_000) return;
  await chrome.action.setBadgeBackgroundColor({ color: latest.state === 'completed' ? '#5865ce' : '#af453e' });
  await chrome.action.setBadgeText({ text: latest.state === 'completed' ? '✓' : '!' });
}

export function syncCaptureProgress() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const groups=new Map();
    for(const row of await listCaptureReceipts()){
      if(!row.jobId||!capturePending(row.state))continue;
      const key=row.jobId;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    const rows=[...groups.values()].sort((a,b)=>(a[0].checkedAt||0)-(b[0].checkedAt||0)).slice(0,5);
    await Promise.allSettled(rows.map(async ([row,...copies]) => {
      const checkedAt = Date.now();
      try {
        const job = await api('/api/' + row.kind + '/' + row.jobId, { signal: AbortSignal.timeout(5000) });
        for(const receipt of [row,...copies])await updateCaptureReceipt(receipt.key,captureSnapshot(job,checkedAt));
      } catch (error) {
        for(const receipt of [row,...copies])await updateCaptureReceipt(receipt.key, { jobId: row.jobId, checkedAt,
          ...(error.status === 404 ? { state: 'removed', message: '服务器已移除这条任务' } : {}) });
      }
    }));
    await updateCaptureBadge();
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export function installCaptureMonitor() {
  if (!chrome.alarms) return;
  chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) void syncCaptureProgress().catch(() => {}); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if(area==='local')announceFinishedTasks(changes);
    if ((area === 'local' && changes.captureReceipts)||(area === 'session' && changes.mediaTasks)) void updateCaptureBadge().catch(() => {});
  });
  chrome.runtime.onStartup.addListener(() => { void syncCaptureProgress().catch(() => {}); });
  void updateCaptureBadge().catch(() => {});
}
