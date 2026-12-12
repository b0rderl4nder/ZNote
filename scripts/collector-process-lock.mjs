import {execFileSync} from 'node:child_process';

function windowsProcess(pid) {
  const script=`$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if($p){@{exists=$true;created=$p.CreationDate.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress}else{'{"exists":false}'}`;
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
    encoding:'utf8',windowsHide:true,timeout:10000,stdio:['ignore','pipe','pipe'],
  }).trim());
}

// Windows kill(pid, 0) can return EPERM for an exited process. Query the
// process table instead; creation time also distinguishes a reused PID.
export function collectorLockActive(lock,{platform=process.platform,inspect=windowsProcess,kill=process.kill}={}) {
  if(!Number.isSafeInteger(lock.pid)||lock.pid<=0||!Number.isFinite(Date.parse(lock.started_at)))throw Error('采集连接器锁记录无效');
  if(platform==='win32'){
    const result=inspect(lock.pid);
    if(result?.exists===false)return false;
    if(result?.exists!==true||!Number.isFinite(Date.parse(result.created)))throw Error('无法确认采集连接器进程状态');
    return Date.parse(result.created)<=Date.parse(lock.started_at);
  }
  try{kill(lock.pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}
}
