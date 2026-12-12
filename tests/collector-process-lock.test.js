import test from 'node:test';
import assert from 'node:assert/strict';
import {collectorLockActive} from '../scripts/collector-process-lock.mjs';
const lock={pid:100880,started_at:'2026-11-16T08:42:45.116Z'};
test('Windows orphan is reclaimable without kill(0), live owner blocks, reused PID is stale',()=>{
 const options={platform:'win32',kill:()=>{throw Object.assign(Error('kill EPERM'),{code:'EPERM'})}};
 assert.equal(collectorLockActive(lock,{...options,inspect:()=>({exists:false})}),false);
 assert.equal(collectorLockActive(lock,{...options,inspect:()=>({exists:true,created:'2026-11-16T08:42:44Z'})}),true);
 assert.equal(collectorLockActive(lock,{...options,inspect:()=>({exists:true,created:'2026-11-17T00:00:00Z'})}),false);
});
test('Unknown process state and malformed lock fail closed',()=>{
 for(const result of [null,{}, {exists:true}, {exists:true,created:'invalid'}])assert.throws(()=>collectorLockActive(lock,{platform:'win32',inspect:()=>result}));
 assert.throws(()=>collectorLockActive(lock,{platform:'win32',inspect:()=>{throw Error('denied')}}),/denied/);
 assert.throws(()=>collectorLockActive({...lock,pid:0}));
 assert.throws(()=>collectorLockActive({...lock,pid:'1;exit'}));
});
test('Other platforms preserve ESRCH and permission handling',()=>{
 assert.equal(collectorLockActive(lock,{platform:'linux',kill:()=>{}}),true);
 assert.equal(collectorLockActive(lock,{platform:'linux',kill:()=>{throw Object.assign(Error(),{code:'ESRCH'})}}),false);
 assert.throws(()=>collectorLockActive(lock,{platform:'linux',kill:()=>{throw Object.assign(Error('denied'),{code:'EPERM'})}}),/denied/);
});
