import test from 'node:test';import assert from 'node:assert/strict';import{releasePolicy,validateRelease,androidCertificate}from'../shared/release-policy.js';
const version='0.10.0',tree='a'.repeat(40),commit='b'.repeat(40);
const manifest=()=>({version,tree,commit,builds:{android:{version,tree,versionCode:10034,previousVersionCode:10033,certificateSha256:'c'.repeat(64)},windows:{version,tree}},assets:['android.apk','win-x64.exe','source.zip'].map(suffix=>({name:'ZNote-'+version+'-'+suffix,file:'/artifacts/ZNote-'+version+'-'+suffix,sha256:'d'.repeat(64)}))});
test('stable releases become Latest; explicit beta versions stay in the prerelease channel',()=>{assert.deepEqual(releasePolicy(version),{version,tag:'v0.10.0',prerelease:false,makeLatest:true});assert.deepEqual(releasePolicy('0.10.1-beta.1'),{version:'0.10.1-beta.1',tag:'android-v0.10.1-beta.1',prerelease:true,makeLatest:false});for(const value of ['0.10','0.10.0-beta','v0.10.0','0.010.0'])assert.throws(()=>releasePolicy(value));});
test('renaming a beta installer cannot make a stable release',()=>{const m=manifest();m.builds.android.version='0.10.0-beta.33';assert.throws(()=>validateRelease(m),/internal version/);m.builds.android.version=version;m.builds.windows.version='0.10.0-beta.28';assert.throws(()=>validateRelease(m),/internal version/);});
test('Android stable upgrades still require a strictly larger installation code',()=>{const m=manifest();assert.equal(validateRelease(m).prerelease,false);m.builds.android.versionCode=10033;assert.throws(()=>validateRelease(m),/must increase/);});
test('a release rejects mismatched build sources and missing or duplicate artifacts',()=>{const m=manifest();m.builds.windows.tree='e'.repeat(40);assert.throws(()=>validateRelease(m),/tested source/);m.builds.windows.tree=tree;m.assets.pop();assert.throws(()=>validateRelease(m),/Missing source/);m.assets=manifest().assets;m.assets.push(m.assets[0]);assert.throws(()=>validateRelease(m),/Duplicate/);});
const androidOnly=()=>{const m=manifest();m.scope='android';delete m.builds.windows;m.builds.android.certificateSha256=androidCertificate;m.assets=m.assets.filter(a=>!a.name.endsWith('.exe'));return m;};
test('an explicit Android release contains its own original-signed APK and matching public source',()=>{
  assert.equal(validateRelease(androidOnly()).makeLatest,true);
  const m=androidOnly();delete m.scope;assert.throws(()=>validateRelease(m),/windows internal version/);
  for(const [mutate,reason] of [
    [x=>x.scope='unknown',/Unknown release scope/],
    [x=>x.builds.windows={version,tree},/another platform/],
    [x=>x.assets.push(manifest().assets[1]),/Unexpected asset/],
    [x=>x.assets.pop(),/Missing source/],
    [x=>x.assets.shift(),/Missing android/],
    [x=>x.builds.android.certificateSha256='0'.repeat(64),/original signing/],
    [x=>x.builds.android.tree='f'.repeat(40),/tested source/],
    [x=>x.builds.android.previousVersionCode='10033',/must increase/],
  ]){const value=androidOnly();mutate(value);assert.throws(()=>validateRelease(value),reason);}
});
