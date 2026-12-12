// One owner for page actions and their feedback. No credentials or network API.
(() => {
  if (window !== top || !/^https?:$/.test(location.protocol) || globalThis.ZNotePageTools) return;
  let host, root, bar, actions, feedback, text, close, timer, owner, menu, more, progress, position, closeMenu, suspended=false, allowed=false, saveAction='save';
  let tab, compact=true, edge='right', idleTimer, hoverTimer, dragging, suppressTabClick=false, pointerInside=false, hoverSuppressed=false;
  let siteAllowed=false, receiptCard, receiptTitle, receiptDetail, lastDownload, receiptOpen=false, receiptTimer;
  const layout=new Set();
  const dismissed=new Set();
  const refresh = () => {
    bar.hidden = !allowed || suspended;
    const show=siteAllowed&&!suspended&&receiptOpen;
    if(!show&&receiptCard.matches(':popover-open'))receiptCard.hidePopover();
    receiptCard.hidden=!show;
    if(show&&receiptCard.isConnected&&!receiptCard.matches(':popover-open'))receiptCard.showPopover();
  };
  function viewport(){
    const box=document.compatMode==='BackCompat'?document.body:document.documentElement;
    return {width:box?.clientWidth||innerWidth,height:box?.clientHeight||innerHeight};
  }
  async function request(type,extra={}) {
    for(let attempt=0;attempt<2;attempt++){
      let result;
      try{result=await chrome.runtime.sendMessage({type,...extra});}
      catch(error){throw Error(/context invalidated|receiving end|message port|channel closed/i.test(error.message||'')?'扩展连接已失效，请重新加载扩展并刷新网页':error.message);}
      if(result){if(!result.ok)throw Error(result.error||'操作失败，请重试');return result;}
      if(!attempt)await new Promise(resolve=>setTimeout(resolve,250));
    }
    throw Error('扩展后台未响应，请重新加载扩展并刷新网页');
  }
  function mount() {
    if (host) {if(!host.isConnected)document.documentElement.append(host);return;}
    host = document.createElement('div'); host.dataset.znotePageTools = 'true';
    host.style.cssText = "all:initial!important;font:13px/1.5 system-ui,'Microsoft YaHei',sans-serif!important;color:#ebedf0!important;position:fixed!important;right:18px!important;bottom:24px!important;z-index:2147483647!important;max-width:calc(100vw - 36px)!important;pointer-events:none!important";
    root = host.attachShadow({mode:'open'});
    const style = document.createElement('style');
    style.textContent = `:host{font:13px/1.5 system-ui,'Microsoft YaHei',sans-serif;color:#ebedf0}*{box-sizing:border-box}[hidden],.hidden{display:none!important}.tools{max-width:min(340px,calc(100vw - 36px));border:1px solid #435063;border-radius:16px;background:#191d24;box-shadow:0 6px 24px #0005;pointer-events:auto;overflow:hidden}.actions{display:flex;align-items:stretch;padding:4px;gap:4px}.actions button{position:static!important;flex:1;min-height:38px;margin:0!important;border:0!important;border-radius:11px!important;background:transparent!important;color:#d7dbe2!important;padding:8px 12px!important;font:600 12px/1.5 system-ui!important;cursor:pointer;box-shadow:none!important;white-space:nowrap}.actions button:hover{background:#323b49!important}.actions button:focus-visible,.feedback button:focus-visible{outline:2px solid #a4afbf;outline-offset:-3px}.actions button:disabled{opacity:.65;cursor:progress}.actions .znote-x-post-button{background:#3a4556!important;color:#f2f3f5!important}.actions:has(.znote-x-post-button) .dock{border-left:1px solid #435063!important;border-radius:0 11px 11px 0!important;padding:8px 10px!important}.feedback{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-top:1px solid #384353;color:#c5cbd5;font-size:12px;line-height:1.6;overflow-wrap:anywhere;max-height:min(45vh,240px);overflow:auto;overscroll-behavior:contain}.feedback[data-error=true]{color:#efc6a0}.feedback span{flex:1;min-width:0}.feedback button{flex-shrink:0;background:none;border:0;color:inherit;font:20px/1 system-ui;cursor:pointer;width:28px;height:28px;border-radius:6px}`;
    style.textContent+=`.tools{overflow:visible}.actions{align-items:center}.actions .drag{flex:0 0 24px;padding:6px 2px!important;cursor:grab;touch-action:none;font-size:18px!important;color:#8896ac!important}.actions .more{flex:0 0 34px;padding:6px!important}.menu{padding:12px;border-top:1px solid #384353}.menu label{display:grid;gap:6px;font-size:12px;color:#a9b3c1}.menu select{width:100%;min-height:38px;background:#242a34;border:1px solid #435063;border-radius:9px;color:#ebedf0;padding:6px;font:inherit}.menu .grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:10px}.menu button{font:12px/1.5 system-ui;color:#d7dbe2;border:1px solid #384353;background:#212731;border-radius:9px;min-height:38px;padding:8px;cursor:pointer}.menu button:hover{background:#323b49}.menu button:focus-visible{outline:2px solid #a4afbf}.menu .help{max-height:35vh;overflow:auto;overscroll-behavior:contain;margin:10px 0 0;color:#b9c1cc;font-size:12px;line-height:1.7}.feedback{flex-wrap:wrap}.progress{width:100%;height:3px;border:0;accent-color:#84a3d1}.actions button{padding:8px!important}.tools:has(.menu:not([hidden])){width:300px}.feedback span{white-space:pre-line}@media(prefers-reduced-motion:no-preference){.progress:indeterminate{opacity:.65}}`;
    style.textContent+=`.edge-tab{display:none;position:relative;width:100%;height:46px;padding:0;border:0;background:transparent;color:#dde1e7;cursor:pointer;touch-action:none;font:italic 700 15px/1 system-ui}.edge-tab .dot{position:absolute;bottom:7px;left:10px;width:4px;height:4px;border-radius:50%;background:#c3c9d3;opacity:0}.edge-tab[data-state=busy] .dot,.edge-tab[data-state=done] .dot,.edge-tab[data-state=error] .dot{opacity:1}.edge-tab[data-state=error] .dot{background:#edb181}.edge-tab:focus-visible{outline:2px solid #bdc5d0;outline-offset:-4px}.tools[data-compact=true]{width:24px;max-width:24px;border-radius:12px 0 0 12px;border-right:0;background:#202824eb;box-shadow:0 2px 12px #0003}.tools[data-edge=left][data-compact=true]{border-radius:0 12px 12px 0;border-left:0;border-right:1px solid #435063}.tools[data-compact=true]>.actions,.tools[data-compact=true]>.menu,.tools[data-compact=true]>.feedback{display:none!important}.tools[data-compact=true]>.edge-tab{display:block}.tools[data-dragging=true][data-compact=true]{border-radius:12px;border:1px solid #435063}.actions .minimize{flex:0 0 28px;padding:6px!important;font-size:16px!important}.dock-announcement{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}@media(prefers-reduced-motion:no-preference){.edge-tab[data-state=busy] .dot{animation:znote-dock-pulse 1.2s ease-in-out infinite}@keyframes znote-dock-pulse{50%{opacity:.35}}}`;
    bar=document.createElement('section');bar.className='tools';bar.dataset.compact='true';bar.dataset.edge=edge;bar.setAttribute('aria-label','ZNote 页面采集工具');bar.hidden=true;
    // Keep the small gap between an expanded bar and the screen edge inside
    // the hover region, so opening under a stationary mouse cannot lose hover.
    style.textContent+=`.tools[data-compact=false]::after{content:'';position:absolute;top:0;bottom:0;width:9px;pointer-events:auto}.tools[data-compact=false][data-edge=right]::after{right:-9px}.tools[data-compact=false][data-edge=left]::after{left:-9px}.tools[data-edge=free]::after{display:none}`;
    style.textContent+=`.actions [data-tool]{min-width:0;overflow:hidden;text-overflow:ellipsis}.actions [data-tool="video"]{flex:0 1 auto}.actions [data-tool="work"]{background:#3a4556!important}.menu{max-height:calc(100dvh - 160px);overflow:auto;overscroll-behavior:contain}.menu .help{position:fixed;width:min(300px,calc(100vw - 16px));margin:0;padding:14px;border:1px solid #435063;border-radius:12px;background:#191d24;box-shadow:0 6px 24px #0005}`;
    style.textContent+=`
      .tools[data-compact=true]>.feedback[data-result=true]:not([hidden]) {
        display:flex!important; position:absolute; bottom:0; right:calc(100% + 8px);
        width:max-content; max-width:min(300px,calc(var(--viewport-width) - 100% - 16px));
        border:1px solid #435063; border-radius:12px; background:#191d24;
        box-shadow:0 4px 16px #0004;
        transform:translateY(var(--result-offset,0px));
      }
      .tools[data-edge=left][data-compact=true]>.feedback[data-result=true] {
        left:calc(100% + 8px); right:auto;
      }
      .tools[data-compact=true][data-dragging=true]>.feedback[data-result=true] { visibility:hidden }
      .edge-tab .download-result { display:none }
      .tools[data-compact=true][data-download-result] { width:120px; max-width:120px; background:#222e42 }
      .tools[data-compact=true][data-download-result]>.edge-tab { display:grid; place-items:center; height:42px }
      .tools[data-download-result] .edge-tab .download-result { display:block; font:650 15px/1 system-ui }
      .tools[data-download-result] .edge-tab .dock-mark, .tools[data-download-result] .edge-tab .dot { display:none }
      .tools[data-download-result=error] .edge-tab { color:#f0c4a4 }
      .download-receipt {
        position:fixed; inset:auto 16px min(132px,30dvh) auto; margin:0; width:312px; max-width:calc(100vw - 32px);
        padding:13px 14px; max-height:min(46dvh,230px); overflow:auto; overscroll-behavior:contain;
        display:grid; grid-template-columns:32px 1fr 30px; gap:10px; align-items:start;
        color:#f6f8fc; background:#202b3d; border:1px solid #8199c5; border-radius:13px;
        box-shadow:0 7px 28px #0007; pointer-events:auto;
      }
      .download-receipt[data-status=failed], .download-receipt[data-status=stopped] { border-color:#d39e79; background:#30251f }
      .receipt-icon { width:32px; height:32px; display:grid; place-items:center; border-radius:9px; background:#405677; font:700 18px/1 system-ui }
      .download-receipt[data-status=failed] .receipt-icon, .download-receipt[data-status=stopped] .receipt-icon { background:#674735 }
      .download-receipt strong { display:block; font:700 17px/1.35 system-ui }
      .download-receipt p { color:#e1e6f0; margin:4px 0 0; font:14px/1.55 system-ui; overflow-wrap:anywhere }
      .download-receipt button { width:30px; height:32px; background:#ffffff15; border:0; border-radius:7px; color:inherit; font:20px/1 system-ui; cursor:pointer }
      .download-receipt button:hover { background:#ffffff2a }
      .download-receipt button:focus-visible { outline:2px solid #c2d5fa }
    `;
    actions=document.createElement('div');actions.className='actions';feedback=document.createElement('div');feedback.className='feedback';feedback.hidden=true;feedback.setAttribute('role','status');
    text=document.createElement('span');close=document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label','关闭采集提示');close.onclick=()=>{if(!progress.hidden)dismissed.add(owner);clear();};
    progress=document.createElement('progress');progress.className='progress';progress.setAttribute('aria-label','采集进度');progress.hidden=true;
    feedback.append(text,close,progress);menu=document.createElement('div');menu.className='menu';menu.hidden=true;
    tab=document.createElement('button');tab.type='button';tab.className='edge-tab';tab.innerHTML='<span class="dock-mark" aria-hidden="true">Z</span><span class="dot" aria-hidden="true"></span><span class="download-result" aria-hidden="true"></span>';tab.setAttribute('aria-label','展开 ZNote 采集工具');tab.setAttribute('aria-expanded','false');tab.title='ZNote · 鼠标掠过或点击展开，拖动调整位置';
    const announcement=document.createElement('span');announcement.className='dock-announcement';announcement.setAttribute('aria-live','polite');
    receiptCard=document.createElement('section');receiptCard.className='download-receipt';receiptCard.hidden=true;
    receiptCard.setAttribute('popover','manual');receiptCard.setAttribute('role','status');
    receiptCard.innerHTML='<span class="receipt-icon" aria-hidden="true"></span><div><strong></strong><p></p></div><button type="button" aria-label="关闭下载提示">×</button>';
    receiptTitle=receiptCard.querySelector('strong');receiptDetail=receiptCard.querySelector('p');
    receiptCard.querySelector('button').onclick=e=>{if(e.isTrusted)dismissReceipt();};
    bar.append(tab,actions,menu,feedback,announcement);root.append(style,bar,receiptCard);document.documentElement.append(host);
    const drag=document.createElement('button');drag.type='button';drag.className='drag';drag.textContent='⠿';drag.setAttribute('aria-label','拖动采集工具栏');drag.title='拖动移动；方向键微调';actions.append(drag);
    more=document.createElement('button');more.type='button';more.className='more';more.textContent='⋯';more.setAttribute('aria-label','更多采集方式');more.setAttribute('aria-expanded','false');actions.append(more);
    more.onclick=e=>{if(!e.isTrusted)return;if(!menu.hidden){closeMenu();return;}menu.hidden=false;more.setAttribute('aria-expanded','true');connect();};
    const minimize=document.createElement('button');minimize.type='button';minimize.className='minimize';minimize.textContent='›';minimize.setAttribute('aria-label','收起并靠边');minimize.title='收起并靠边';minimize.onclick=()=>collapse(true);actions.append(minimize);
    tab.onclick=e=>{if(!e.isTrusted||suppressTabClick){suppressTabClick=false;return;}expand();if(e.detail===0)actions.querySelector('[data-tool]:not(:disabled)')?.focus();};
    menu.innerHTML='<div class="menu-heading"><label for="znote-tools-destination">目标知识库</label></div><select id="znote-tools-destination" aria-label="目标知识库"><option value="">正在读取…</option></select><div class="grid"></div><p class="help" role="tooltip" hidden></p>';
    style.textContent+=`.menu-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}.menu .help-button{border-radius:50%;width:26px;min-height:26px;padding:0}.menu .link-toggle{width:100%;margin-top:8px}.link-form{display:grid;gap:6px;margin-top:8px}.link-form textarea{width:100%;min-height:72px;resize:vertical;border:1px solid #435063;border-radius:8px;background:#212731;color:#ebedf0;padding:8px;font:12px/1.5 system-ui}.progress{appearance:none}.progress::-webkit-progress-bar{background:#323b49;border-radius:3px}.progress::-webkit-progress-value{background:#84a3d1;border-radius:3px}`;
    const destination=menu.querySelector('select');destination.disabled=true;
    async function connect(){if(saveAction==='download')return;destination.disabled=true;try{const {value}=await request('media-connect');destination.replaceChildren(new Option('未分类',''),...value.collections.map(c=>new Option(c.display_name || c.name, c.id)));if(value.collection_id&&!value.collections.some(c=>c.id===value.collection_id))throw Error('目标知识库已删除，请在扩展设置中重新选择');destination.value=value.collection_id||'';destination.disabled=false;}catch(e){notice(e.message,{error:true,key:'tools'});}}
    destination.onchange=async()=>{destination.disabled=true;try{await request('media-destination',{collection_id:destination.value});}catch(e){notice(e.message,{error:true,key:'tools'});}finally{await connect();}};
    const grid=menu.querySelector('.grid');
    for(const [label,action] of [['框选截图','region'],['可见页面截图','screenshot'],['保存页面正文','article'],['解析作品视频','video'],['前往知识库','library'],['扩展设置','settings']]){
      const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.action=action;grid.append(button);
      button.onclick=async e=>{if(!e.isTrusted)return;closeMenu();root.dispatchEvent(new CustomEvent('tools-close'));button.disabled=true;try{
        if(action==='region'){await request('page-tools-action',{action});return;}
        if(action==='screenshot'){globalThis.ZNotePageTools.suspend(true);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));}
        else if(action==='video')globalThis.ZNotePageTools.progress('正在提交视频解析…',{key:'work'});
        const result=await request('page-tools-action',{action});
        if(result.job)await track(result.job,'imports');
        else if(action==='screenshot'){if(result.item?.kind==='download')await track(result.item);else notice('页面截图已保存到知识库',{key:'tools'});}
      }catch(e){notice(e.message,{error:true,key:'work'});}finally{button.disabled=false;if(action==='screenshot')globalThis.ZNotePageTools.suspend(false);}};
    }
    const linkToggle=document.createElement('button');linkToggle.type='button';linkToggle.className='link-toggle';linkToggle.textContent='粘贴作品链接';linkToggle.setAttribute('aria-expanded','false');menu.append(linkToggle);
    const linkForm=document.createElement('form');linkForm.className='link-form';linkForm.hidden=true;linkForm.innerHTML='<textarea aria-label="作品链接或分享文字" placeholder="粘贴链接或整段分享文字"></textarea><button type="submit">采集链接中的作品</button>';menu.append(linkForm);
    linkToggle.onclick=()=>{linkForm.hidden=!linkForm.hidden;linkToggle.setAttribute('aria-expanded',String(!linkForm.hidden));if(!linkForm.hidden)linkForm.querySelector('textarea').focus();};
    linkForm.onsubmit=async e=>{e.preventDefault();if(!e.isTrusted)return;const input=linkForm.querySelector('textarea'),button=linkForm.querySelector('button');if(!input.value.trim()){input.focus();return;}button.disabled=true;closeMenu();try{dismissed.delete('work');globalThis.ZNotePageTools.progress('正在提交作品链接…',{key:'work'});const job=await confirmedWork('link',input.value);if(job)await track(job);}catch(error){notice(error.message,{error:true,key:'work'});}finally{button.disabled=false;}};
    const hint=document.createElement('button');hint.type='button';hint.className='help-button';hint.textContent='?';hint.setAttribute('aria-label','页面采集说明');hint.setAttribute('aria-expanded','false');menu.querySelector('.menu-heading').append(hint);
    const help=menu.querySelector('.help');help.textContent='采集当前作品支持 X、小红书、B 站及能公开读取的图集和网页；需要登录的作品可用页面正文或媒体嗅探。框选截图：拖动选择，Enter 保存、Esc 取消。鼠标掠过边缘 Z 页签自动展开，也可点击展开；拖动页签或把手移动，靠边松手吸附收起；方向键微调，位置自动记住。移开鼠标后闲置四秒自动收起，菜单和视频面板使用中保持展开。下载结束会弹出结果卡片，之后收起的页签保留文字，展开可再次查看。进度显示服务器实际阶段和数量，不估算下载百分比。';
    let pinned=false;const show=()=>{help.hidden=false;hint.setAttribute('aria-expanded','true');const a=hint.getBoundingClientRect(),b=help.getBoundingClientRect();help.style.left=Math.max(8,Math.min(a.left,innerWidth-b.width-8))+'px';help.style.top=Math.max(8,Math.min(a.top>b.height+16?a.top-b.height-8:a.bottom+8,innerHeight-b.height-8))+'px';},hide=()=>{help.hidden=true;hint.setAttribute('aria-expanded','false');};
    hint.onclick=()=>{pinned=!pinned;pinned?show():hide();};hint.onpointerenter=e=>{if(e.pointerType==='mouse')show();};hint.onpointerleave=e=>{if(e.pointerType==='mouse'&&!pinned)hide();};hint.onfocus=show;hint.onblur=()=>{if(!pinned)hide();};
    closeMenu=()=>{menu.hidden=true;more.setAttribute('aria-expanded','false');pinned=false;hide();};
    document.addEventListener('pointerdown',e=>{if(!e.composedPath().includes(host))closeMenu();},true);
    let expandedByTouch;
    root.addEventListener('click',event=>{
      // The compatibility click can land on a different button now that the dock is wider.
      if(!expandedByTouch||!event.isTrusted||event.detail===0||!(event.pointerType==='touch'||event.sourceCapabilities?.firesTouchEvents))return;
      const {x,y,until}=expandedByTouch;
      expandedByTouch=null;
      if(performance.now()>until||Math.hypot(event.clientX-x,event.clientY-y)>5)return;
      event.preventDefault();event.stopImmediatePropagation();
    },true);
    for(const handle of [drag,tab]){
      handle.onpointerdown=e=>{if(!e.isTrusted||e.button!==0||dragging)return;clearTimeout(hoverTimer);hoverSuppressed=true;clearTimeout(idleTimer);if(handle===drag)e.preventDefault();const b=host.getBoundingClientRect();dragging={id:e.pointerId,x:e.clientX,y:e.clientY,left:b.left,top:b.top,moved:false,original:position&&{...position}};handle.setPointerCapture(e.pointerId);};
      handle.onpointermove=e=>{if(!dragging||e.pointerId!==dragging.id)return;if(!dragging.moved&&Math.hypot(e.clientX-dragging.x,e.clientY-dragging.y)<5)return;e.preventDefault();dragging.moved=true;bar.dataset.dragging='true';place({x:dragging.left+e.clientX-dragging.x,y:dragging.top+e.clientY-dragging.y});};
      const finish=e=>{
        if(!dragging||e.pointerId!==dragging.id)return;
        const previous=dragging;dragging=null;delete bar.dataset.dragging;
        // Touch capture can omit the compatibility click after a moved window.
        // Activate a stationary trusted touch on release; ignore its later click.
        if(!previous.moved&&e.type==='pointerup'&&e.pointerType==='touch'&&handle===tab){
          expandedByTouch={x:e.clientX,y:e.clientY,until:performance.now()+350};
          suppressTabClick=true;setTimeout(()=>suppressTabClick=false,250);expand();
        }
        if(previous.moved){
          suppressTabClick=handle===tab&&e.type!=='pointercancel';setTimeout(()=>suppressTabClick=false,250);
          if(e.type==='pointercancel'){position=previous.original;edge=position?.edge??null;place();}
          else{const b=host.getBoundingClientRect();position={x:b.left,y:b.top};edge=null;if(compact||b.left<48||viewport().width-b.right<48)collapse(false);else{place();persistPosition();}}
        }
        scheduleCollapse();
      };
      handle.onpointerup=finish;handle.onpointercancel=finish;handle.onlostpointercapture=finish;
      handle.onkeydown=e=>{const delta={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];if(!delta)return;e.preventDefault();if(e.key==='ArrowLeft')edge=compact?'left':null;if(e.key==='ArrowRight')edge=compact?'right':null;const b=host.getBoundingClientRect();place({x:b.left+delta[0],y:b.top+delta[1],edge});persistPosition();};
    }
    bar.addEventListener('pointerenter',e=>{pointerInside=true;clearTimeout(idleTimer);if(e.isTrusted&&e.pointerType==='mouse'&&!e.buttons&&compact&&!hoverSuppressed){clearTimeout(hoverTimer);hoverTimer=setTimeout(()=>{if(pointerInside&&compact&&!dragging&&!hoverSuppressed&&allowed&&!suspended&&!bar.hidden)expand();},120);}});
    bar.addEventListener('pointerleave',()=>{pointerInside=false;clearTimeout(hoverTimer);if(!dragging)hoverSuppressed=false;scheduleCollapse()});
    bar.addEventListener('focusin',()=>clearTimeout(idleTimer));bar.addEventListener('focusout',()=>scheduleCollapse());bar.addEventListener('click',scheduleCollapse);
    new MutationObserver(refresh).observe(actions,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden']});
    const resize=new ResizeObserver(()=>place());
    resize.observe(bar);
    resize.observe(document.documentElement);
    window.addEventListener('resize',()=>place());
    document.addEventListener('visibilitychange',scheduleReceiptHide);
    root.addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();clear();closeMenu();root.dispatchEvent(new CustomEvent('tools-close'));collapse(true);}});
    place();
  }
  function scheduleCollapse(){clearTimeout(idleTimer);if(compact||dragging||suspended)return;idleTimer=setTimeout(()=>{const focused=root.activeElement,keyboardFocus=focused&&focused!==tab&&focused.matches(':focus-visible');if(!pointerInside&&menu.hidden&&!keyboardFocus&&!externalOpen())collapse(false);else scheduleCollapse();},4000);}
  function externalOpen(){const overlay=document.querySelector('[data-znote-overlay]');return !!overlay?.shadowRoot?.querySelector('.panel:not(.hidden):not([hidden]),.preview:not(.hidden):not([hidden])');}
  function expand(){compact=false;bar.dataset.compact='false';tab.setAttribute('aria-expanded','true');if(lastDownload&&!lastDownload.dismissed)openReceipt();place();scheduleCollapse();}
  function collapse(focus){clearTimeout(idleTimer);clearTimeout(hoverTimer);hoverSuppressed=pointerInside;if(!host)return;const b=host.getBoundingClientRect();edge=edge||(b.left+b.width/2<viewport().width/2?'left':'right');position={x:b.left,y:position?.y??b.top,edge};closeMenu?.();root.dispatchEvent(new CustomEvent('tools-close'));compact=true;bar.dataset.compact='true';bar.dataset.edge=edge;tab.setAttribute('aria-expanded','false');place();persistPosition();if(focus)tab.focus();}
  function emitLayout(){const b=host.getBoundingClientRect();for(const fn of layout)fn(b.height,b);}
  function place(next){
    if(next){position=next;if(!dragging)edge=next.edge??null;}if(!host)return;
    const {width,height}=viewport();
    if(!position)position={x:width,y:height-96,edge:'right'};
    // Temporary menu/progress growth may need more space. Preserve the chosen
    // anchor so collapsing the toolbar returns to the same place.
    const b=bar.getBoundingClientRect();if(compact&&!dragging&&!edge)edge=position.x+b.width/2<width/2?'left':'right';bar.dataset.edge=edge||'free';
    const x=dragging?.moved?Math.max(0,Math.min(position.x,width-b.width)):edge==='left'?(compact?0:8):edge==='right'?width-b.width-(compact?0:8):Math.max(8,Math.min(position.x,width-b.width-8)),y=Math.max(8,Math.min(position.y,height-b.height-8));
    host.style.setProperty('right','auto','important');host.style.setProperty('bottom','auto','important');host.style.setProperty('left',x+'px','important');host.style.setProperty('top',y+'px','important');
    bar.style.setProperty('--viewport-width',width+'px');
    receiptCard.style.maxWidth=Math.max(0,width-32)+'px';
    if(compact&&feedback.dataset.result==='true')feedback.style.setProperty('--result-offset',Math.max(0,8-y-b.height+feedback.offsetHeight)+'px');
    emitLayout();
  }
  function persistPosition(){const b=host.getBoundingClientRect();position={x:b.left,y:b.top,edge};request('page-tools-position',{position}).catch(e=>notice(e.message,{error:true,key:'tools'}));}
  function notice(message,{error=false,key='post',busy=false,download=false}={}){
    mount();
    if(error&&!busy&&receiptOpen&&lastDownload?.status==='failed'&&lastDownload.message===message)return;
    if(download||(!busy&&['post','work'].includes(key))){
      clear(key);
      const receipt={id:crypto.randomUUID(),status:error?'failed':'complete',operation:download?'download':'save',message,updated:Date.now()};
      showReceipt(receipt);
      request('page-tools-receipt',{receipt}).catch(()=>{});
      return;
    }
    if(busy&&dismissed.has(key))return;
    if(!busy)dismissed.delete(key);
    clearTimeout(timer);
    owner=key;
    text.textContent=message;
    feedback.dataset.error=String(error);
    feedback.dataset.result=String(!busy);
    feedback.hidden=false;
    progress.hidden=!busy;
    tab.dataset.state=busy?'busy':error?'error':'done';
    updateTabLabel(message);
    root.querySelector('.dock-announcement').textContent=message;
    if(!busy)timer=setTimeout(()=>{
      feedback.dataset.result='false';
      if(!compact)clear(key);
    },error?20000:8000);
    place();
  }
  function updateTabLabel(message=''){
    const label=bar.dataset.downloadResult?receiptTitle.textContent:message;
    tab.title='ZNote · '+(label||'鼠标掠过或点击展开，拖动调整位置');
    tab.setAttribute('aria-label','展开 ZNote 采集工具'+(label?'：'+label:''));
  }
  function clear(key) { if(!feedback || (key && key!==owner))return;clearTimeout(timer);feedback.hidden=true;owner=null;delete tab.dataset.state;updateTabLabel();root.querySelector('.dock-announcement').textContent='';place(); }
  function scheduleReceiptHide(){
    clearTimeout(receiptTimer);
    if(receiptOpen&&!document.hidden)receiptTimer=setTimeout(()=>{receiptOpen=false;refresh();},12000);
  }
  function openReceipt(){receiptOpen=true;refresh();scheduleReceiptHide();}
  function showReceipt(receipt){
    if(!receipt||lastDownload?.updated>receipt.updated||(lastDownload?.id===receipt.id&&lastDownload.status===receipt.status))return;
    if(!feedback.hidden&&text.textContent===receipt.message)clear();
    lastDownload=receipt;
    const label=receipt.operation==='save'?{complete:'入库成功',failed:'入库失败',stopped:'入库已停止'}[receipt.status]:{complete:'下载完成',failed:'下载失败',stopped:'下载已停止'}[receipt.status];
    receiptCard.querySelector('button').setAttribute('aria-label',receipt.operation==='save'?'关闭入库提示':'关闭下载提示');
    receiptCard.dataset.status=receipt.status;
    receiptCard.querySelector('.receipt-icon').textContent=receipt.status==='complete'?'✓':'!';
    receiptTitle.textContent=label;
    receiptDetail.textContent=receipt.message===label?'文件已保存到浏览器的下载目录。':receipt.message;
    bar.dataset.downloadResult=receipt.status==='complete'?'done':'error';
    tab.querySelector('.download-result').textContent=label;
    updateTabLabel();
    openReceipt();place();
  }
  function dismissReceipt(){
    if(!lastDownload)return;
    lastDownload={...lastDownload,dismissed:true};
    receiptOpen=false;delete bar.dataset.downloadResult;
    scheduleReceiptHide();refresh();place();
    updateTabLabel(owner?text.textContent:'');
    request('page-tools-receipt',{dismiss:lastDownload.id}).catch(()=>{});
  }
  function reportDownload(job){
    showReceipt({...job,status:job.status==='completed'?'complete':job.status});
  }
  async function confirmedWork(action,text){
    let {job}=await request('page-tools-action',{action,text,repeat:'check'});
    while(job?.repeat_required){
      const choice=await globalThis.ZNoteConfirmRepeat(job,root);
      if(choice==='view')return job;
      if(!choice){clear('work');return null;}
      ({job}=await request('page-tools-action',{action,text,repeat:choice,previousId:job.id}));
    }
    return job;
  }
  async function track(job,kind='captures'){
    if(['download','media'].includes(job?.kind))kind=job.kind;
    const started=Date.now();
    let misses=0;
    while(['queued','running','saving'].includes(job?.status)){
      if(lastDownload?.id===job.id&&lastDownload.status==='failed'&&!lastDownload.dismissed)dismissReceipt();
      globalThis.ZNotePageTools.progress(`${job.message||'等待服务器处理'} · 可离开本页，在 ZNote 的「任务」查看`,{key:'work',elapsed:Math.floor((Date.now()-started)/1000)});
      await new Promise(resolve=>setTimeout(resolve,1500));
      const current=await request('page-tools-status',{id:job.id,kind}).catch(()=>null);
      if(!current?.job?.status){
        if(++misses<4)continue;
        clear('work');
        notice('任务仍在后台，可在 ZNote 的「任务」查看结果。',{key:'tools'});
        return {...job,detached:true};
      }
      misses=0;
      job=current.job;
    }
    if(kind==='download'&&['completed','failed'].includes(job?.status)){clear('work');reportDownload(job);return job;}
    if(['completed','failed','cancelled'].includes(job?.status)){
      clear('work');
      if(lastDownload?.id===job.id&&lastDownload.status===(job.status==='completed'?'complete':job.status==='cancelled'?'stopped':'failed')){
        openReceipt();
        return job;
      }
      showReceipt({id:job.id,status:job.status==='completed'?'complete':job.status==='cancelled'?'stopped':'failed',
        operation:'save',message:job.message||'已保存到知识库',updated:Date.now()});
      return job;
    }
    throw Error(job?.message||'未返回有效采集任务，请重试');
  }
  globalThis.ZNotePageTools = {
    register(key,node){mount();actions.querySelector(`[data-tool="${key}"]`)?.remove();node.dataset.tool=key;actions.insertBefore(node,key==='post'?actions.querySelector('.drag').nextSibling:more);refresh();return node;},
    notice,
    trackDownload: track,
    progress(message,{key='post',elapsed=0}={}){notice(`${message}${elapsed?' · 已用 '+elapsed+' 秒':''}`,{key,busy:true});const count=message.match(/(\d+)\/(\d+)/);if(count){progress.max=Number(count[2]);progress.value=Number(count[1]);}else progress.removeAttribute('value');},
    suspend(value){mount();suspended=value;if(value)root.dispatchEvent(new CustomEvent('tools-close'));refresh();},
    clear,
    get host(){return host;},
    onClose(fn){mount();root.addEventListener('tools-close',fn);},
    onLayout(fn){mount();layout.add(fn);emitLayout();},
  };
  let work;
  async function refreshSettings(){try{const {value}=await request('media-settings',{znotePage:!!document.querySelector('meta[name="znote-app"]')});siteAllowed=!value.blocked;allowed=siteAllowed&&value.dock!==false;saveAction=value.saveAction==='download'?'download':'save';mount();refreshMode();refresh();}catch{siteAllowed=allowed=false;if(bar)refresh();}}
  function refreshMode(){
    const download=saveAction==='download';
    menu.querySelector('select').hidden=download;
    menu.querySelector('.menu-heading label').textContent=download?'下载到浏览器默认目录':'目标知识库';
    menu.querySelector('[data-action="article"]').textContent=download?'下载页面正文':'保存页面正文';
    menu.querySelector('.link-form button').textContent=download?'下载链接中的作品':'采集链接中的作品';
    if(work&&!work.disabled){work.textContent=download?'下载当前作品':'采集当前作品';work.setAttribute('aria-label',download?'下载当前作品':'采集当前作品');}
  }
  function updateWork(){
    mount();const x=/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(location.hostname)&&/^\/[\w]+\/status\/\d+/.test(location.pathname);
    if(x){work?.remove();work=null;return;}
    if(work&&work.dataset.url!==location.href){work.remove();work=null;}
    if(!work){
      work=document.createElement('button');work.type='button';work.className='znote-work-button';work.dataset.url=location.href;work.setAttribute('aria-label','采集当前作品');globalThis.ZNotePageTools.register('work',work);
      work.onclick=async e=>{
        if(!e.isTrusted||e.currentTarget.disabled)return;
        const button=e.currentTarget,mode=saveAction;button.disabled=true;button.textContent='采集中…';closeMenu();
        try{dismissed.delete('work');globalThis.ZNotePageTools.progress('正在提交当前作品…',{key:'work'});const candidate=await confirmedWork('work');if(!candidate){button.disabled=false;refreshMode();return;}const job=await track(candidate);button.textContent=job.detached?'已提交':job.status==='failed'?'重试下载':job.kind==='download'?'已下载 ✓':'已保存 ✓';}
        catch(error){button.textContent='重试采集';notice(error.message,{error:true,key:'work'});}
        finally{button.disabled=false;if(mode!==saveAction)refreshMode();}
      };
    }
    refreshMode();
  }
  chrome.runtime.onMessage.addListener(message=>{
    if(message.type==='media-settings-changed')refreshSettings();
    if(message.type==='media-page-changed'){updateWork();if(!work?.disabled)clear('work');}
    if(message.type==='page-tools-download-receipt')showReceipt(message.receipt);
    const task=message.type==='media-task-update'&&message.task;
    if(task?.action==='download'&&task.origin===location.origin&&['complete','failed'].includes(task.status))reportDownload(task);
  });
  mount();request('page-tools-position').then(result=>{if(result.position)place(result.position);}).catch(()=>{});updateWork();refreshSettings();
  request('page-tools-receipt').then(result=>showReceipt(result.receipt)).catch(()=>{});
  new MutationObserver(()=>{if(host&&!host.isConnected)mount();}).observe(document.documentElement,{childList:true});
})();
