import test from 'node:test';
import assert from 'node:assert/strict';
import {announceFinishedTasks} from '../addons/browser/clipper/capture-feedback.js';
import {captureSnapshot} from '../addons/browser/clipper/capture-receipts.js';

test('capture notifications use the actual finish time and attempt', () => {
  const sent = [];
  globalThis.chrome = {notifications:{create:async (id,options)=>sent.push({id,...options})},runtime:{getURL:path=>path}};
  try {
    const now = Date.now();
    const id = 'capture-fixture';
    const receipt = {key:'receipt-fixture',jobId:id,kind:'captures',title:'长图集'};
    const previous = {...receipt,state:'running',checkedAt:now};
    const result = (finishedAt,fields={}) => ({...receipt,state:'failed',finishedAt,checkedAt:now,...fields});
    const notify = (oldValue,newValue) => announceFinishedTasks({captureReceipts:{oldValue,newValue}});

    notify([previous],[result(now-3*60*60_000,{message:'E-Hentai 图集超过 200 张，请分段采集'})]);
    notify([previous],[result(null)]);
    assert.deepEqual(sent,[],'polling a legacy failure does not make it a new result');

    const active = {...previous,attempt:'new',activeObservedAt:now-1000};
    notify([active],[result(now,{attempt:'old'})]);
    notify([active],[result(now-120_000,{attempt:'new'})]);
    assert.deepEqual(sent,[],'an older attempt or result that predates active observation is ignored');

    const done = result(now,{attempt:'new',message:'第 204 张请求超时'});
    notify([active],[done]);
    notify([done,{...active,key:'copy',checkedAt:now+1}],[done,{...done,key:'copy',checkedAt:now+2}]);
    assert.equal(sent.length,1,'duplicate receipts do not announce the same finish again');
    assert.match(sent[0].message,/第 204 张请求超时/);

    const retried = {...active,attempt:'retry'};
    notify([done,retried],[result(now+1,{attempt:'retry',state:'completed'})]);
    assert.match(sent[1].title,/完成/);

    const remote={...receipt,remote:true,attempt:3};
    notify([{...remote,state:'running',activeObservedAt:now-400_000}],[{...remote,state:'failed'}]);
    notify([{...remote,state:'running',activeObservedAt:now-1000}],[{...remote,state:'failed',attempt:2}]);
    assert.equal(sent.length,2,'a remote delivery needs recent confirmation of the same attempt');
    notify([{...remote,state:'running',activeObservedAt:now-1000}],[{...remote,state:'completed'}]);
    assert.equal(sent.length,3);
  } finally {
    delete globalThis.chrome;
  }
});

test('capture timing distinguishes a successful poll from the terminal event itself', () => {
  const now = Date.now(), finished = new Date(now-1000).toISOString();
  const old = captureSnapshot({id:'one',status:'failed',finished_at:finished},now);
  assert.equal(old.finishedAt,Date.parse(finished));
  assert.equal(old.checkedAt,now);
  assert.equal(old.activeObservedAt,null);
  const running = captureSnapshot({id:'one',status:'running',attempt:0},now);
  assert.equal(running.attempt,0);
  assert.equal(running.activeObservedAt,now);
  assert.equal(running.finishedAt,null);
});
