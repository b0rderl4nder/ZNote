// Release metadata follows the embedded version; callers cannot promote beta bytes by a flag.
import{execFileSync,spawn}from'node:child_process';import{readFile,writeFile,readdir}from'node:fs/promises';import{createReadStream,existsSync}from'node:fs';import{createHash}from'node:crypto';import{join}from'node:path';import{validateRelease,androidCertificate}from'../shared/release-policy.js';import assert from'node:assert/strict';
const args=process.argv.slice(2),manifestPath=args.find(a=>!a.startsWith('--'));assert.ok(manifestPath,'Provide a verified release manifest');const manifest=JSON.parse(await readFile(manifestPath,'utf8')),policy=validateRelease(manifest);const gh=(...a)=>execFileSync('gh',a,{encoding:'utf8',windowsHide:true,maxBuffer:3e6}),git=(...a)=>execFileSync('git',a,{encoding:'utf8',windowsHide:true});
assert.equal(git('rev-parse','HEAD').trim(),manifest.commit);assert.equal(git('rev-parse','HEAD^{tree}').trim(),manifest.tree);assert.equal(git('branch','--show-current').trim(),'main');assert.equal(git('rev-parse','origin/main').trim(),manifest.commit);
const repo=JSON.parse(gh('repo','view','--json','nameWithOwner')).nameWithOwner;const ci=JSON.parse(gh('run','view',String(manifest.ciRun),'--json','headSha,headBranch,workflowName,event,conclusion,jobs'));assert.equal(ci.headSha,manifest.commit);assert.equal(ci.headBranch,'main');assert.equal(ci.workflowName,'Test and build');assert.ok(['push','workflow_dispatch'].includes(ci.event),'Expected CI that ran on main');assert.equal(ci.conclusion,'success');for(const name of['test (windows-latest)','test (ubuntu-24.04)'])assert.equal(ci.jobs.find(j=>j.name===name)?.conclusion,'success');
for(const asset of manifest.assets){const hash=createHash('sha256');for await(const chunk of createReadStream(asset.file))hash.update(chunk);assert.equal(hash.digest('hex'),asset.sha256,asset.name+' changed after verification');}
if(manifest.scope==='android'){
  const build=manifest.builds.android,apk=manifest.assets.find(a=>a.name.endsWith('-android.apk')).file;
  const gradle=git('show',manifest.commit+':clients/android/app/build.gradle');
  assert.equal(gradle.match(/^\s*versionName\s+['"]([^'"]+)['"]/m)?.[1],policy.version,'Published Android sources have a different version name');
  assert.equal(Number(gradle.match(/^\s*versionCode\s+(\d+)\s*$/m)?.[1]),build.versionCode,'Published Android sources have a different install code');
  const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT;
  assert.ok(sdk,'Point ANDROID_HOME at the installed SDK to inspect the actual APK');
  const base=join(sdk,'build-tools'),aapt=process.platform==='win32'?'aapt.exe':'aapt';
  const toolVersion=(await readdir(base)).filter(n=>/^\d+\.\d+\.\d+$/.test(n)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).find(n=>existsSync(join(base,n,aapt))&&existsSync(join(base,n,'lib/apksigner.jar')));
  assert.ok(toolVersion,'Android SDK build tools required');
  const tools=join(base,toolVersion),inspect=(cmd,...args)=>execFileSync(cmd,args,{encoding:'utf8',windowsHide:true});
  const pkg=inspect(join(tools,aapt),'dump','badging',apk).split(/\r?\n/)[0];
  assert.equal(pkg.match(/^package: name='([^']+)'/)?.[1],'io.github.borderarea01.znote');
  assert.equal(pkg.match(/ versionName='([^']+)'/)?.[1],policy.version,'APK version mismatch');
  assert.equal(Number(pkg.match(/ versionCode='(\d+)'/)?.[1]),build.versionCode,'APK install code mismatch');
  const java=process.env.JAVA_HOME?join(process.env.JAVA_HOME,'bin',process.platform==='win32'?'java.exe':'java'):'java';
  const cert=inspect(java,'-Xmx96m','-jar',join(tools,'lib/apksigner.jar'),'verify','--print-certs',apk);
  assert.deepEqual([...cert.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})\s*$/gm)].map(m=>m[1]),[androidCertificate],'APK signing certificate mismatch');
  const expectedSource=manifest.assets.find(a=>a.name.endsWith('-source.zip')).sha256;
  const archive=spawn('git',['archive','--format=zip','--prefix=ZNote-source/',manifest.commit],{stdio:['ignore','pipe','inherit'],windowsHide:true});
  const hash=createHash('sha256');archive.stdout.on('data',chunk=>hash.update(chunk));
  const status=await new Promise((ok,fail)=>{archive.on('error',fail);archive.on('close',ok);});
  assert.equal(status,0,'Could not reconstruct public source archive');assert.equal(hash.digest('hex'),expectedSource,'Archive differs from the checked public commit');
}
const currentMain=()=>gh('api','repos/'+repo+'/git/ref/heads/main','--jq','.object.sha').trim();
assert.equal(currentMain(),manifest.commit,'Remote main advanced since verification');
if(!args.includes('--publish')){console.log(JSON.stringify({repo,...policy,assets:manifest.assets.map(a=>a.name),checked:true}));process.exit(0);}
const lookup=()=>JSON.parse(gh('api','repos/'+repo+'/releases?per_page=100')).find(r=>r.tag_name===policy.tag);let release=lookup();if(!release){const flags=['release','create',policy.tag,'--repo',repo,'--target',manifest.commit,'--title','ZNote '+policy.version+(manifest.scope==='android'?' · Android':''),'--draft','--notes-file',manifest.notesFile];if(policy.prerelease)flags.push('--prerelease');gh(...flags);release=lookup();}assert.ok(release,'Draft release must be readable before upload');
assert.equal(release.target_commitish,manifest.commit,'Existing tag targets another commit');
for(const asset of manifest.assets){let uploaded=JSON.parse(gh('api','repos/'+repo+'/releases/'+release.id+'/assets?per_page=100')).find(a=>a.name===asset.name);if(!uploaded){gh('release','upload',policy.tag,asset.file,'--repo',repo);uploaded=JSON.parse(gh('api','repos/'+repo+'/releases/'+release.id+'/assets?per_page=100')).find(a=>a.name===asset.name);}assert.equal(uploaded?.digest,'sha256:'+asset.sha256);}
assert.equal(currentMain(),manifest.commit,'Remote main advanced during asset upload');
if(manifest.scope==='android'){const uploaded=JSON.parse(gh('api','repos/'+repo+'/releases/'+release.id+'/assets?per_page=100'));assert.deepEqual(uploaded.map(a=>a.name).sort(),manifest.assets.map(a=>a.name).sort(),'Draft contains unexpected assets');}
gh('api','--method','PATCH','repos/'+repo+'/releases/'+release.id,'-F','draft=false','-F','prerelease='+policy.prerelease,'-f','make_latest='+policy.makeLatest);const published=JSON.parse(gh('api','repos/'+repo+'/releases/tags/'+policy.tag));assert.equal(published.draft,false);assert.equal(published.prerelease,policy.prerelease);if(policy.makeLatest)assert.equal(JSON.parse(gh('api','repos/'+repo+'/releases/latest')).tag_name,policy.tag);await writeFile(manifestPath+'.published.json',JSON.stringify({repo,...policy,url:published.html_url,commit:manifest.commit},null,2));console.log('Published '+published.html_url);
