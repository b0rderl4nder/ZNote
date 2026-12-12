import {waitForDownload} from './gallery-download.js';
import { settings, prepareImageRequests, connection } from './client.js';
import { publishDownloadReceipt, rememberMediaResult } from './download-receipts.js';
import { taskThumbnail } from './task-metadata.js';

const KEY = 'mediaTasks';
const OFFSCREEN_PATH = 'media-worker.html';
let creating;

async function load() {
  const stored = (await chrome.storage.session.get(KEY))[KEY] || {};
  const cutoff = Date.now() - 24 * 3600000;
  for (const [id, task] of Object.entries(stored)) if ((task.updated || task.created || 0) < cutoff) delete stored[id];
  return stored;
}
async function save(tasks) { await chrome.storage.session.set({ [KEY]: tasks }); }

export async function ensureOffscreen() {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const exists = 'getContexts' in chrome.runtime
    ? (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })).length > 0
    : (await clients.matchAll()).some(client => client.url === url);
  if (exists) return;
  if (!creating) creating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['BLOBS'],
    justification: '在不打开新标签页的情况下处理并合并用户选择的视频',
  }).finally(() => { creating = null; });
  await creating;
}

export async function startMediaTask(resource, action, tabId, providedConfig = null) {
  if (!['save', 'download'].includes(action)) throw new Error('后台任务类型无效');
  let config = providedConfig || await settings();
  if(action==='save'||['work','hls','youtube'].includes(resource.kind))config=await connection(config,{localOnly:true});
  if (action === 'save' && !config.token) throw new Error('请先在连接设置中连接 ZNote');
  if (resource.kind === 'hls' && !config.token) throw new Error('m3u8 合并需要先连接 ZNote');
  if(action==='download'&&['image','work'].includes(resource.kind))await prepareImageRequests();
  const origin = new URL((await chrome.tabs.get(tabId)).url).origin;
  const candidate = {
    id: crypto.randomUUID(), tabId, origin, resourceId: resource.id,
    resourceKind:resource.kind,collection_id:action==='save'?config.collection_id||null:null,server:config.server,
    title: resource.title, source: resource.source_url, thumbnail:taskThumbnail(resource.thumbnail||resource.poster,resource.source_url),
    action, status: 'queued', message: '正在加入后台任务…',
    created: Date.now(), updated: Date.now(),
  };
  const task=await navigator.locks.request(KEY,async()=>{
    const tasks=await load();
    const existing=Object.values(tasks).find(row=>row.resourceId===resource.id&&row.action===action
      &&(row.collection_id||null)===candidate.collection_id&&row.server===candidate.server
      &&(row.tabId===tabId||resource.kind==='work'&&row.resourceKind==='work'&&row.origin===origin)
      &&['queued','running'].includes(row.status));
    if(existing){
      existing.watchTabs=[...new Set([...(existing.watchTabs||[]),tabId])].slice(-20);
      await save(tasks);
      return existing;
    }
    tasks[candidate.id]=candidate;
    await save(tasks);
    return candidate;
  });
  if(task.id!==candidate.id)return task;
  try {
    await ensureOffscreen();
    const response = await chrome.runtime.sendMessage({
      target: 'media-worker', type: 'media-task-run',
      task: { ...task, resource, config: {
        server: config.server, token: config.token,
        collection_id: config.collection_id, tags: config.tags || '',
      } },
    });
    if (!response?.ok) throw new Error(response?.error || '后台视频任务启动失败');
    return task;
  } catch(error) {
    await updateMediaTask({id:task.id,status:'failed',message:error?.message||'后台视频任务启动失败'});
    throw error;
  }
}

export async function mediaTasksForTab(tabId) {
  return Object.values(await load()).filter(task => task.tabId === tabId).sort((a, b) => b.updated - a.updated).slice(0, 20);
}

export const downloadJob = task => ({...task, kind:task.action==='save'?'media':'download', status:task.status==='complete'?'completed':task.status});
export async function getDownloadJob(id, tabId) {
  const task=(await load())[id];
  if(!task || (task.tabId!==tabId&&!task.watchTabs?.includes(tabId)))return null;
  return downloadJob(task);
}

export async function updateMediaTask(patch) {
  if (!patch?.id) throw new Error('后台任务编号无效');
  const task=await navigator.locks.request(KEY,async()=>{
    const tasks=await load(), current=tasks[patch.id];
    if(!current)return null;
    Object.assign(current,patch,{updated:Date.now()});
    await save(tasks);
    return current;
  });
  if (!task) return null;
  if (task.action === 'download' && ['complete', 'failed'].includes(task.status)) {
    await publishDownloadReceipt(task.tabId, task.origin, task).catch(() => {});
  } else if (['complete','failed','stopped'].includes(task.status)) {
    await rememberMediaResult(task).catch(() => {});
  }
  chrome.tabs.sendMessage(task.tabId, { type: 'media-task-update', task }, { frameId: 0 }).catch(() => {});
  return task;
}

export async function downloadMediaBlob(message) {
  if (message.browserFile) {
    const url = new URL(message.url);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('浏览器下载地址无效');
  } else if (!message.url?.startsWith('blob:' + chrome.runtime.getURL(''))) {
    throw new Error('后台下载地址无效');
  }
  const id = await chrome.downloads.download({ url: message.url, filename: message.filename, conflictAction: 'uniquify', saveAs: false });
  return waitForDownload(id);
}
