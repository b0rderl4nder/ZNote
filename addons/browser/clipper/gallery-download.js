export function imageFilename(title, index, url, mime) {
  const clean = String(title).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^[. ]+|[. ]+$/g,'').slice(0,80) || '作品图片';
  const ext = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif','image/bmp':'bmp'}[mime.split(';')[0]] || new URL(url).pathname.match(/\.(jpe?g|png|webp|gif|avif|bmp)$/i)?.[1];
  if(!ext)throw Error('无法确认图片格式');
  return `ZNote/${clean}/${String(index+1).padStart(3,'0')}.${ext.toLowerCase()}`;
}
export async function downloadBlob(blob, filename, signal) {
  signal?.throwIfAborted();
  const url=URL.createObjectURL(blob);
  let id;
  try {
    id=await chrome.downloads.download({url,filename,conflictAction:'uniquify',saveAs:false});
    await waitForDownload(id,signal);
  } finally { URL.revokeObjectURL(url); }
}

export function waitForDownload(id,signal){
  // Browser downloads may outlive the page. A slow transfer or a user pause
  // must never be turned into a cancellation by the extension.
  return new Promise((resolve,reject)=>{
    let timer,done=false;
    function finish(error){
      if(done)return;
      done=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      chrome.downloads.onChanged.removeListener(changed);
      chrome.downloads.onErased?.removeListener(erased);
      if(error)reject(error);else resolve({id});
    }
    function erased(key){if(key===id)finish(Error('下载记录已移除，请在浏览器下载列表核对文件'));}
    function state(value,reason){
      if(value==='complete')finish();
      if(value==='interrupted')finish(Error(reason==='USER_CANCELED'?'已取消下载':'浏览器下载中断'+(reason?'（'+reason+'）':'')));
    }
    function changed(delta){if(delta.id===id)state(delta.state?.current,delta.error?.current);}
    async function inspect(){
      try{
        const [row]=await chrome.downloads.search({id});
        if(!row)return erased(id);
        state(row.state,row.error);
      }catch(error){return finish(error);}
      if(!done)timer=setTimeout(inspect,30000);
    }
    chrome.downloads.onChanged.addListener(changed);
    chrome.downloads.onErased?.addListener(erased);
    function abort(){
      chrome.downloads.cancel(id).catch(()=>{});
      finish(Error('已停止'));
    }
    if(signal?.aborted)return abort();
    signal?.addEventListener('abort',abort,{once:true});
    inspect();
  });
}
