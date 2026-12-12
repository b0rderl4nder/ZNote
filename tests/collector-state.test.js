import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {loadCollectorState,saveCollectorState} from '../scripts/collector-state.mjs';
test('zeroed state is preserved for diagnosis and cloud replay can persist again',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'znote-collector-'));try{
 await writeFile(join(dir,'state.json'),Buffer.alloc(11));const logs=[];
 assert.deepEqual(await loadCollectorState(dir,m=>logs.push(m)),{jobs:[]});assert.equal(logs.length,1);
 const archived=(await readdir(dir)).find(n=>n.startsWith('state-corrupt-'));assert.deepEqual(await readFile(join(dir,archived)),Buffer.alloc(11));
 const state={jobs:[{id:'retained-job',local_id:'existing-local-task'}]};await saveCollectorState(dir,state);assert.deepEqual(await loadCollectorState(dir),state);
 assert.equal((await readdir(dir)).filter(n=>n.endsWith('.tmp')).length,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
