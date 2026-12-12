import {readFile,rename,open} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {publishRename} from '../server/atomic-files.js';
export async function loadCollectorState(dir,report=console.error){
 const path=join(dir,'state.json');let raw;
 try{raw=await readFile(path,'utf8');}catch(e){if(e.code==='ENOENT')return {jobs:[]};throw e;}
 try{const state=JSON.parse(raw);if(!state||!Array.isArray(state.jobs))throw new SyntaxError('Invalid state');return state;}
 catch(e){if(!(e instanceof SyntaxError))throw e;await rename(path,join(dir,'state-corrupt-'+randomUUID()+'.json'));report('collector_state_invalid_archived_cloud_replay_pending');return {jobs:[]};}
}
export async function saveCollectorState(dir,value){
 const temp=join(dir,'state-'+randomUUID()+'.tmp');const file=await open(temp,'wx',0o600);
 try{await file.writeFile(JSON.stringify(value));await file.sync();}finally{await file.close();}
 await publishRename(temp,join(dir,'state.json'),{replace:true});
}
