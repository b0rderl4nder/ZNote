import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createCaptureInboxReader} from '../server/capture-inbox.js';

test('download history fetches pending cloud work even when the connector is offline', async () => {
  const root=await mkdtemp(resolve('artifacts/capture-inbox-'));
  const dir=join(root,'cloudflare-collector');
  await mkdir(dir);
  const now=Date.parse('2026-12-01T01:00:00Z');
  const created_at=new Date(now-10000).toISOString();
  let calls=0;
  const read=createCaptureInboxReader(root,(origin,secret,options)=>{
    assert.equal(origin,'https://inbox.example');
    assert.equal(secret,'test-secret');
    assert.equal(options.timeoutMs,4000);
    return async path=>{
      assert.equal(path,'/connector/history');
      calls++;
      return {
        synced_at:new Date(now).toISOString(),collector_online:false,
        jobs:[{id:'12345678-1234-4234-9234-123456789abc',status:'queued',created_at,
          source_url:'https://x.com/user/status/123',lease:'private',input:{text:'private'}}],
      };
    };
  });
  assert.deepEqual(await read({now}),{status:'disabled',jobs:[]});
  await writeFile(join(dir,'config.json'),JSON.stringify({relay_origin:'https://inbox.example',connector_secret:'test-secret'}));
  assert.equal((await read({now})).status,'waiting');
  const result=await read({refreshRemote:true,now});
  assert.equal(result.status,'collector_offline');
  assert.equal(result.jobs.length,1);
  assert.equal(result.jobs[0].status,'queued');
  assert.equal(result.jobs[0].lease,undefined);
  assert.equal(result.jobs[0].input,undefined);
  assert.equal((await read({refreshRemote:true,now:now+20000})).jobs.length,1);
  assert.equal(calls,1);
  assert.equal((await read({now:now+181000})).status,'stale');
});
