export function taskTitle(value) {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  if (/^(?:https?:\/\/|[a-z0-9.-]+\.[a-z]{2,}\/)/i.test(title)) return '';
  return title;
}

export function taskThumbnail(value, base) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 2048 ? url.href : '';
  } catch { return ''; }
}

export async function readTaskTabMetadata(tab, source) {
  try {
    const requested = new URL(source), open = new URL(tab.url);
    requested.hash = open.hash = '';
    if (!tab.id || requested.href !== open.href) return {};
    let timer;
    const details = await Promise.race([
      chrome.tabs.sendMessage(tab.id,{type:'task-source-metadata',source:requested.href},{frameId:0}).catch(() => null),
      new Promise(resolve => { timer = setTimeout(resolve,600); }),
    ]).finally(() => clearTimeout(timer));
    return {title:taskTitle(details?.title)||taskTitle(tab.title),thumbnail:taskThumbnail(details?.thumbnail,requested.href)};
  } catch { return {}; }
}

function knownSource(source) {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return {};
    const gallery = url.pathname.match(/^\/g\/(\d+)\/[a-z0-9]+\/?$/i);
    if (gallery && ['ex.moonchan.xyz','e-hentai.org','exhentai.org'].includes(url.hostname)) {
      return { url, id: gallery[1], site: url.hostname === 'ex.moonchan.xyz' ? 'Moonchan' : 'E-Hentai', kind:'gallery' };
    }
    const video = url.pathname.match(/^\/video\/(BV[a-z0-9]+|av\d+)\/?$/i);
    if (video && /^(?:(?:www|m)\.)?bilibili\.com$/.test(url.hostname)) {
      return { url, id:video[1], site:'哔哩哔哩', kind:'video' };
    }
  } catch {}
  return {};
}

export function taskSourceLabel(source, type) {
  const {site,id,kind} = knownSource(source);
  if (kind === 'gallery') return { site, title: '图集 ' + id };
  if (kind === 'video') return { site, title: '视频 ' + id };
  let host = '';
  try { host = new URL(source).hostname.replace(/^www\./, ''); } catch {}
  return { site:host, title:type };
}

export function galleryTaskMetadata(document, source) {
  const title = document.querySelector('#gn')?.textContent || document.querySelector('#gj')?.textContent;
  if (!taskTitle(title)) return {};
  const cover = document.querySelector('#gd1 [style]')?.getAttribute('style')?.match(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/i)?.[1];
  return { title:taskTitle(title), thumbnail:taskThumbnail(cover || document.querySelector('#gdt img')?.getAttribute('src'), source) };
}

export async function publicTaskMetadata(source, request = fetch) {
  const {url,id,kind} = knownSource(source);
  if (!kind) return {};
  const options = {signal:AbortSignal.timeout(4500), credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'};
  if (kind === 'video') {
    const key = /^bv/i.test(id) ? 'bvid' : 'aid';
    const response = await request('https://api.bilibili.com/x/web-interface/view?' + key + '=' + (key==='aid'?id.slice(2):id), options);
    if (!response.ok) return {};
    const {data} = await response.json();
    const matches = key === 'bvid' ? data?.bvid === id : String(data?.aid) === id.slice(2);
    if (!matches) return {};
    let thumbnail = taskThumbnail(data.pic,url.href);
    if (thumbnail) {
      const cover = new URL(thumbnail);
      if (/(^|\.)hdslb\.com$/.test(cover.hostname)&&!cover.search&&/\.(jpg|jpeg|png|webp)$/i.test(cover.pathname)) {
        cover.protocol = 'https:';
        cover.pathname += '@320w.webp';
        thumbnail = cover.href;
      }
    }
    return {title:taskTitle(data.title),thumbnail};
  }
  // Retrieve the gallery's first document only, without waiting for image pages.
  const response = await request(url.origin + url.pathname, options);
  if (!response.ok || !response.body) return {};
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let size = 0, html = '';
  try {
    while (size < 384 * 1024) {
      const {done,value} = await reader.read();
      if (done) break;
      html += decoder.decode(value.subarray(0,384 * 1024-size),{stream:true});
      size += value.byteLength;
    }
  } finally { void reader.cancel().catch(() => {}); }
  const template = document.createElement('template');
  template.innerHTML = html;
  return galleryTaskMetadata(template.content,url.href);
}
