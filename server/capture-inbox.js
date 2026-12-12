import {readFile, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {jsonClient} from './connector-client.js';

const uuid = /^[a-f0-9-]{36}$/i;
const states = new Set(['queued','running','failed','completed']);
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const allowedUrl = value => {
  if (typeof value !== 'string' || value.length > 8192) return '';
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
};

// Read the connector's atomic snapshot by default. Opening task history may
// refresh the fixed inbox directly, with a short timeout and a shared cache.
export function createCaptureInboxReader(dataDir, connect = jsonClient) {
  const directory = join(dataDir, 'cloudflare-collector');
  const configPath=join(directory,'config.json');
  let cached, inFlight, checkedAt=0;
  async function refresh(now) {
    if(inFlight)return inFlight;
    if(now-checkedAt<30000)return;
    checkedAt=now;
    inFlight=(async()=>{
      try{
        const config=JSON.parse(await readFile(configPath,'utf8'));
        const client=connect(config.relay_origin,config.connector_secret,{remote:true,timeoutMs:4000});
        const history=await client('/connector/history');
        if(validDate(history?.synced_at)&&Array.isArray(history.jobs))cached=history;
      }catch{/* An older or unavailable inbox can still use its local snapshot. */}
      finally{inFlight=null;}
    })();
    return inFlight;
  }
  return async ({refreshRemote=false,now=Date.now()}={})=>{
    const configured = await stat(configPath).then(s => s.isFile(), error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (!configured) return {status:'disabled', jobs:[]};
    if(refreshRemote)await refresh(now);
    let history;
    try { history = JSON.parse(await readFile(join(directory,'state.json'),'utf8'))?.history; }
    catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    if(cached&&(!validDate(history?.synced_at)||Date.parse(cached.synced_at)>Date.parse(history.synced_at)))history=cached;
    if (!validDate(history?.synced_at) || !Array.isArray(history.jobs)) return {status:'waiting', jobs:[]};
    const jobs = history.jobs.slice(0,200).filter(row => row && uuid.test(row.id || '') &&
      states.has(row.status) && validDate(row.created_at)).map(row => ({
      id: row.id,
      local_id: uuid.test(row.local_id || '') ? row.local_id : null,
      status: row.status,
      title: String(row.title || '').slice(0,200),
      message: String(row.message || '').slice(0,2000),
      source_url: allowedUrl(row.source_url),
      collection_id: uuid.test(row.collection_id || '') ? row.collection_id : null,
      created_at: row.created_at,
      activity_at: validDate(row.activity_at) ? row.activity_at : row.created_at,
    }));
    return {
      status: Math.abs(now - Date.parse(history.synced_at)) >= 180000 ? 'stale' : history.collector_online===false ? 'collector_offline' : 'online',
      synced_at: history.synced_at,
      jobs,
    };
  };
}
