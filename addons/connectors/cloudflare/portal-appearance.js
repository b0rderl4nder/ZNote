// Included at the start of both portal routes, before their DOM is painted.
export const portalAppearanceScript=`
(()=>{
  const root=document.documentElement,media=matchMedia('(prefers-color-scheme: dark)');
  if(typeof window.ZNoteCapture?.authorize==='function')root.dataset.client='android';
  let state;
  function read(){
    let stored={},native={};
    try{stored=JSON.parse(localStorage.getItem('znote-appearance')||'{}')||{};}catch{}
    try{native=JSON.parse(window.ZNoteAppearance?.snapshot?.()||'{}')||{};}catch{}
    return {...stored,...native};
  }
  function paint(value){
    state=value||read();const mode=['light','dark','system'].includes(state.mode)?state.mode:'system';
    root.dataset.theme=mode==='system'?(media.matches?'dark':'light'):mode;
    root.dataset.style=state.style==='glitch'?'glitch':'minimal';
    root.dataset.motion=state.motion==='still'?'still':'dynamic';
    const button=document.getElementById('appearance');
    if(button){button.setAttribute('aria-pressed',String(root.dataset.style==='glitch'));button.textContent=root.dataset.style==='glitch'?'经典外观':'建筑故障';}
  }
  function attach(){
    const button=document.getElementById('appearance');paint();
    if(button)button.onclick=()=>{
      const next={...state,style:root.dataset.style==='glitch'?'minimal':'glitch',mode:state.mode||'system'};paint(next);
      try{localStorage.setItem('znote-appearance',JSON.stringify(next));}catch{}
      try{window.ZNoteAppearance?.set?.(JSON.stringify(next));}catch{}
    };
  }
  paint();document.addEventListener('DOMContentLoaded',attach,{once:true});
  window.addEventListener('znote:native-appearance',event=>paint({...state,...event.detail}));
  window.ZNoteAppearance?.subscribe?.(value=>paint({...state,...value}));
  media.addEventListener('change',()=>paint(state));
})();
`;
export const portalAppearanceCss=`
html[data-client=android] .browser-tools,html[data-client=android] #appearance,html[data-client=android] .portal-header>.logo,html[data-client=android] .portal-header>div{display:none}
html[data-client=android] main{margin:12px auto 24px}
html[data-client=android] .portal-header{justify-content:flex-end;padding:0;margin-bottom:8px;background:none}
html[data-client=android][data-theme=light] #online{color:#52647c}
html[data-client=android][data-theme=dark] #online{color:#afbdd0}
html[data-theme=light]{color-scheme:light}
html[data-style=minimal][data-theme=light]{color-scheme:light;background:#f2f5f9;color:#1d2b40}
html[data-style=minimal][data-theme=light] form,html[data-style=minimal][data-theme=light] section>section{background:#fff;border-color:#d4dce8}
html[data-style=minimal][data-theme=light] input,html[data-style=minimal][data-theme=light] select,html[data-style=minimal][data-theme=light] textarea{background:#f5f7fb;color:#1d2b40;border-color:#c6d1e0}
html[data-style=minimal][data-theme=light] label,html[data-style=minimal][data-theme=light] header p,html[data-style=minimal][data-theme=light] #online,html[data-style=minimal][data-theme=light] .job p,html[data-style=minimal][data-theme=light] footer{color:#52647c}
html[data-style=minimal][data-theme=light] .secondary{color:#274f85;border-color:#c6d1e0}
html[data-style=minimal][data-theme=light] .job{border-color:#d4dce8}
html[data-style=minimal][data-theme=light] a{color:#245db6}
html[data-style=minimal][data-theme=light] #status{color:#87511e}

#appearance{margin-left:auto;flex-shrink:0;font-size:11px}#online{margin-left:0}
html[data-style=glitch]{background:#111b29;color:#e9f0f8}html[data-style=glitch] main{--panel:#192738;--field:#203146;--edge:#405872;--text:#e9f0f8;--muted:#afc1d6}
html[data-style=glitch] header{padding:24px 16px;background:linear-gradient(90deg,#10243ac7,#10243a40),url('/themes/glitch/architecture-clean-mobile.webp') center/cover;border-radius:7px}
html[data-style=glitch] main{--signal-fill:var(--panel)}
.logo{background:url('/themes/glitch/icon.svg?v=10') center/contain no-repeat;border:0;font-size:0}
html[data-style=glitch] form,html[data-style=glitch] section>section{background:var(--panel);border-color:var(--edge);border-radius:10px}
html[data-style=glitch] input,html[data-style=glitch] select,html[data-style=glitch] textarea{background:var(--field);color:var(--text);border-color:var(--edge)}html[data-style=glitch] button{background:#1859a8;border-color:#4281c8;color:#fff}
html[data-style=glitch] label,html[data-style=glitch] .job p,html[data-style=glitch] footer{color:var(--muted)}html[data-style=glitch] a{color:var(--text)}html[data-style=glitch] header p,html[data-style=glitch] #online{color:#e3edfa}
html[data-style=glitch][data-theme=light]{background:#edf2f7;color:#192d45}html[data-style=glitch][data-theme=light] main{--panel:#fcfdff;--field:#e6edf5;--edge:#bdccdd;--text:#192d45;--muted:#4c6179}
html[data-style=glitch][data-theme=light] header{color:#fff}html[data-style=glitch][data-theme=light] #status{color:#945b24}
`;
