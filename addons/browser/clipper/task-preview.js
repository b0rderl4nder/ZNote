import { api, serverUrl } from './client.js';
import { publicTaskMetadata, readTaskTabMetadata, taskSourceLabel, taskThumbnail, taskTitle } from './task-metadata.js';

export function taskPreviews(getConfig) {
  const library = new Map(), sources = new Map(), pending = new WeakMap();
  const sourceCache = 'taskSourcePreviews';
  async function sourcePreview(source) {
    const rows = (await chrome.storage.local.get(sourceCache))[sourceCache] || [];
    const recent = rows.find(row=>row.source===source);
    if (recent && Date.now()-recent.time < 86400000) return recent;
    const url = new URL(source);
    url.hash = '';
    const tabs=await chrome.tabs.query({url:url.origin+url.pathname+'*'}).catch(()=>[]);
    const exact=tabs.find(tab=>tab.url?.split('#')[0]===url.href);
    const active=exact?await readTaskTabMetadata(exact,source):{};
    const publicInfo=active.title&&active.thumbnail?{}:await publicTaskMetadata(source).catch(() => ({}));
    const data={title:publicInfo.title||active.title,thumbnail:active.thumbnail||publicInfo.thumbnail};
    if (!data.title && !data.thumbnail) return recent || {};
    await navigator.locks.request(sourceCache, async () => {
      const latest = (await chrome.storage.local.get(sourceCache))[sourceCache] || [];
      await chrome.storage.local.set({[sourceCache]:[{source,...data,time:Date.now()},...latest.filter(row=>row.source!==source)].slice(0,40)});
    }).catch(() => {});
    return data;
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      observer.unobserve(entry.target);
      pending.get(entry.target)?.();
    }
  }, {rootMargin:'40px'});

  function localItem(config, server, itemId) {
    const origin = serverUrl(config.server);
    if (!itemId || !config.token || (server && origin !== serverUrl(server))) return null;
    const key = origin + '/' + itemId;
    if (!library.has(key)) library.set(key, (async () => {
      const route = {...config, remote:false};
      const item = await api('/api/items/'+encodeURIComponent(itemId),{signal:AbortSignal.timeout(4500)},route);
      let thumbnail;
      if (/^\/media\/[a-f0-9-]+\/thumbnail$/i.test(item.thumbnail_url || '')) {
        try {
          const response = await fetch(origin+item.thumbnail_url,{credentials:'omit',redirect:'error',
            headers:{Authorization:'Bearer '+route.token},signal:AbortSignal.timeout(4500)});
          if (response.ok && /^image\//i.test(response.headers.get('content-type') || '')) thumbnail = URL.createObjectURL(await response.blob());
        } catch {}
      }
      return {title:taskTitle(item.group_title||item.title),thumbnail};
    })().catch(() => {
      setTimeout(() => library.delete(key), 10000);
      return {};
    }));
    return library.get(key);
  }

  return (card, {title,sourceTitle,source,itemId,server,thumbnail,type} = {}) => {
    if (!type) type = card.firstElementChild?.textContent || '采集作品';
    let header = card.querySelector('.task-preview');
    if (!header) {
      header = document.createElement('div');
      header.className = 'task-preview';
      const cover = document.createElement('div');
      cover.className = 'task-cover';
      const placeholder = document.createElement('span');
      placeholder.setAttribute('aria-hidden','true');
      const image = document.createElement('img');
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.hidden = true;
      image.addEventListener('error', () => { image.hidden = true; });
      cover.append(placeholder,image);
      const label = document.createElement('strong');
      label.className = 'task-title';
      const meta = document.createElement('div');
      meta.className = 'task-meta';
      const status = document.createElement('span');
      const site = document.createElement('span');
      status.className = 'task-state';
      site.className = 'task-site';
      meta.append(status, site);
      header.append(cover,label,meta);
      card.firstElementChild.after(header);
    }
    const [cover,label,meta] = header.children, [status,site] = meta.children;
    const [placeholder,image] = cover.children;
    placeholder.textContent = /视频/.test(type) ? '▶' : '▧';
    const labels = taskSourceLabel(source,type);
    site.textContent = labels.site;
    status.textContent = ({
      queued:'排队中',running:'进行中',saving:'正在入库',completed:'已完成',complete:'已完成',failed:'失败',
      cancelled:'已取消',stopped:'已停止',removed:'记录已失效',pending:'等待更新',submitting:'等待确认',
    })[card.dataset.state] || '等待确认';
    const clean = taskTitle(title), fallback = taskTitle(sourceTitle);
    const sourceImage = taskThumbnail(thumbnail,source);
    const signature = JSON.stringify([clean,fallback,source,itemId,server,sourceImage,type]);
    if (header.dataset.signature === signature) return;
    header.dataset.signature = signature;
    const name = value => { label.textContent = value; label.title = value; };
    const show = value => {
      if (value && image.getAttribute('src')!==value) {
        image.hidden = false;
        image.src = value;
      }
    };
    name(clean || fallback || labels.title);
    image.hidden = true;
    image.removeAttribute('src');
    show(sourceImage);
    observer.unobserve(card);
    pending.set(card, async () => {
      const isCurrent = () => card.isConnected && header.dataset.signature === signature;
      const saved = itemId ? await localItem(getConfig(),server,itemId) : null;
      if (!isCurrent()) return;
      if (saved?.title) name(saved.title);
      if (saved?.thumbnail) show(saved.thumbnail);
      if (!source || ((saved?.thumbnail || sourceImage) && (saved?.title || clean || fallback))) return;
      if (!sources.has(source)) sources.set(source,sourcePreview(source).catch(() => ({})));
      const publicInfo = await sources.get(source);
      if (!isCurrent()) return;
      if (!(saved?.title || clean) && publicInfo.title) name(publicInfo.title);
      if (!(saved?.thumbnail || sourceImage)) show(publicInfo.thumbnail);
    });
    observer.observe(card);
  };
}
