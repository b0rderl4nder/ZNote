import assert from 'node:assert/strict';
import {basename} from 'node:path';

export const androidCertificate='4e42f079d9ac5c4154a53eaa3ea6a82720ddc8be3ad3c9f84d0bea7abc62101b';

export function releasePolicy(version){
  assert.match(version,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/,'Use x.y.z or x.y.z-beta.n');
  const prerelease=version.includes('-beta.');
  return {version,tag:(prerelease?'android-v':'v')+version,prerelease,makeLatest:!prerelease};
}

export function validateRelease(manifest){
  const policy=releasePolicy(manifest.version);
  const scope=manifest.scope===undefined?'all':manifest.scope;
  assert.ok(scope==='all'||scope==='android','Unknown release scope');
  assert.match(manifest.commit,/^[a-f0-9]{40}$/,'Release must name its checked commit');
  assert.match(manifest.tree,/^[a-f0-9]{40}$/,'Release must name its tested source tree');
  if(scope==='android')assert.deepEqual(Object.keys(manifest.builds??{}),['android'],'Android-only release cannot claim another platform build');
  for(const platform of scope==='android'?['android']:['android','windows']){
    const build=manifest.builds?.[platform];
    assert.equal(build?.version,policy.version,platform+' internal version must match release');
    assert.equal(build?.tree,manifest.tree,platform+' must use the tested source tree');
  }
  assert.ok(Number.isSafeInteger(manifest.builds.android.previousVersionCode)&&manifest.builds.android.previousVersionCode>=0&&Number.isSafeInteger(manifest.builds.android.versionCode)&&manifest.builds.android.versionCode>manifest.builds.android.previousVersionCode,'Android install code must increase');
  assert.match(manifest.builds.android.certificateSha256,/^[a-f0-9]{64}$/);
  if(scope==='android')assert.equal(manifest.builds.android.certificateSha256,androidCertificate,'Android update must use original signing certificate');
  const names=new Set();
  for(const asset of manifest.assets){
    assert.equal(basename(asset.file),asset.name,'Asset name must match its actual file');
    assert.ok(!names.has(asset.name),'Duplicate release asset');names.add(asset.name);
    assert.match(asset.sha256,/^[a-f0-9]{64}$/);
  }
  const suffixes=scope==='android'?['android.apk','source.zip']:['android.apk','win-x64.exe','source.zip'];
  const required=suffixes.map(suffix=>'ZNote-'+policy.version+'-'+suffix);
  for(const [index,name] of required.entries())assert.ok(names.has(name),'Missing '+suffixes[index]);
  if(scope==='android')for(const name of names)assert.ok([...required,'SHA256SUMS.txt','BUILD-SOURCES.json'].includes(name),'Unexpected asset in Android-only release: '+name);
  return policy;
}
