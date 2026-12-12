import{readFile,mkdir,open,unlink}from'node:fs/promises';import{resolve,join}from'node:path';import{setTimeout as sleep}from'node:timers/promises';
import{createCollector,jsonClient}from'../addons/connectors/cloudflare/collector.js';
import{collectorLockActive}from'./collector-process-lock.mjs';
import{loadCollectorState,saveCollectorState}from'./collector-state.mjs';
const dir=resolve(process.argv[2]||'data/cloudflare-collector');await mkdir(dir,{recursive:true});
const config=JSON.parse(await readFile(join(dir,'config.json'),'utf8'));
const lockPath=join(dir,'run.lock');let lock;
try{lock=await open(lockPath,'wx');}catch(error){if(error.code!=='EEXIST')throw error;const previous=await readFile(lockPath,'utf8');if(collectorLockActive(JSON.parse(previous)))throw Error('远程采集连接器已有进程运行');if(await readFile(lockPath,'utf8')!==previous)throw Error('采集连接器锁已改变，请等待下一次启动');await unlink(lockPath);lock=await open(lockPath,'wx');}
await lock.writeFile(JSON.stringify({pid:process.pid,started_at:new Date().toISOString()}));await lock.close();
try {
const state=await loadCollectorState(dir);
const save=value=>saveCollectorState(dir,value);
const collector=createCollector({local:jsonClient(config.local_origin,config.local_token),relay:jsonClient(config.relay_origin,config.connector_secret,{remote:true}),state,save});
let stopped=false,lastError='';process.on('SIGINT',()=>{stopped=true;});process.on('SIGTERM',()=>{stopped=true;});
while(!stopped){try{await collector.step();if(lastError)console.log('collector_connection_restored');lastError='';}catch(error){const code=error.status||error.code||'connection';if(String(code)!==lastError){console.error('collector_connection_failed '+code);lastError=String(code);}}await sleep(10000);}
}
finally{await unlink(lockPath).catch(()=>{});}
