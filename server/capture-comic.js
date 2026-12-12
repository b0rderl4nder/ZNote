import {parseHTML} from 'linkedom';
import { MAX_CAPTURE_GROUP_IMAGES } from '../shared/capture-limits.js';

const fail=message=>Object.assign(Error(message),{status:422});
export function mhjiaChapterPath(value) {
  const url = new URL(value);
  return /^(?:www\.)?mhjia\.cc$/i.test(url.hostname) && /^\/novel\d+\/chapter\d+\.html$/i.test(url.pathname)
    ? url.pathname.toLowerCase()
    : null;
}

export function extractComicChapter(html,source){
  const url=new URL(source);
  if(mhjiaChapterPath(url))return mhjiaChapter(html,url);
  if(/^(?:www\.)?mangapill\.com$/i.test(url.hostname)&&/^\/chapters\/\d+-\d+\/[^/]+\/?$/.test(url.pathname))return mangaPillChapter(html,url);
  if(!/^(?:www\.)?kxmh8\.(?:com|cc|top)$/i.test(url.hostname)||!/^\/comic\d+\/chapter\d+\.html$/.test(url.pathname))return null;
  const {document}=parseHTML(html),chapter=document.querySelector('.single');
  const pages=[...(chapter?.querySelectorAll('.font_max img.comic_img')||[])];
  if(!pages.length)throw fail('漫画章节尚未提供正文图片，请确认已打开章节阅读页');
  if(pages.length>MAX_CAPTURE_GROUP_IMAGES)throw fail(`单次图片组最多 ${MAX_CAPTURE_GROUP_IMAGES} 张`);
  // Keep DOM order and the complete signed URL; navigation and ads are excluded.
  const images=pages.map(img=>{
    try{
      const image=new URL(img.getAttribute('data-original')||img.getAttribute('data-src')||img.getAttribute('src')||'',url);
      return /^https?:$/.test(image.protocol)&&!image.username&&!image.password&&/\.(?:webp|jpe?g|png|gif|avif)$/i.test(image.pathname)?image.href:'';
    }catch{return '';}
  });
  if(images.some(url=>!url)||new Set(images).size!==pages.length)throw fail('漫画章节有缺失或重复的图片地址，未按不完整章节采集');
  const title=(chapter.querySelector('h1')?.textContent?.trim()||document.title||'漫画章节').slice(0,200);
  return {kind:'note',url:url.href,title,content:`章节：${title}`,images,image_candidates:images.map(url=>[url]),default_image_mode:'group'};
}

function mhjiaChapter(html, url) {
  const { document } = parseHTML(html);
  const chapter = document.querySelector('.chapter-content');
  if (!chapter) return null;
  const pages = [...chapter.querySelectorAll('img.comic_img')];
  // The same path can also serve text. Let the article extractor handle it.
  if (!pages.length && chapter.textContent.trim()) return null;
  if (!pages.length) throw fail('漫画家未提供章节图片，请确认已打开章节阅读页');
  if (pages.length > MAX_CAPTURE_GROUP_IMAGES) throw fail(`单次图片组最多 ${MAX_CAPTURE_GROUP_IMAGES} 张`);
  const images = pages.map((page, index) => {
    if (page.id !== `img${index}`) throw fail('漫画家章节页码不连续，未采集缺页章节');
    let image;
    try { image = new URL(page.getAttribute('data-original') || '', url); }
    catch { throw fail('漫画家章节原图地址无效'); }
    if (image.protocol !== 'https:' || image.username || image.password || image.port ||
        !/^img\d+\.du8\.in$/i.test(image.hostname) || !/^\/hmpic\/.+\.(?:webp|jpe?g|png|gif|avif)$/i.test(image.pathname)) {
      throw fail('漫画家章节原图地址无效');
    }
    return image.href;
  });
  if (new Set(images).size !== pages.length) throw fail('漫画家章节图片重复，未采集不完整章节');
  const breadcrumbs = [...document.querySelectorAll('ol.breadcrumb h1')]
    .map(heading => heading.textContent.trim()).filter(Boolean);
  const title = ([...new Set(breadcrumbs)].join(' · ') || document.title || '漫画章节').slice(0, 200);
  return { kind: 'note', url: url.href, title, content: `章节：${title}\n页数：${images.length}`,
    images, image_candidates: images.map(image => [image]), default_image_mode: 'group', parser: 'mhjia-chapter-v1' };
}

function mangaPillChapter(html,url){
  const {document}=parseHTML(html),pages=[...document.querySelectorAll('chapter-page')];
  if(!pages.length)throw fail('Mangapill 尚未提供完整章节图片，请打开章节阅读页后重试');
  if(pages.length>MAX_CAPTURE_GROUP_IMAGES)throw fail(`单次图片组最多 ${MAX_CAPTURE_GROUP_IMAGES} 张`);
  const images=pages.map((page,index)=>{
    // The page counter also lets us reject partially loaded chapters instead
    // of reporting success for the first visible page or a missing middle page.
    const counter=page.textContent.match(/\bpage\s+(\d+)\s*\/\s*(\d+)\b/i);
    if(!counter||Number(counter[1])!==index+1||Number(counter[2])!==pages.length)throw fail('Mangapill 章节页数不完整，未按缺页章节采集，请重试');
    const nodes=page.querySelectorAll('picture img.js-page');
    if(nodes.length!==1)throw fail('Mangapill 章节图片缺失，请重试');
    const img=nodes[0],value=img.getAttribute('data-src')||img.getAttribute('src')||'';
    try{
      const image=new URL(value,url);
      if(value&&/^https?:$/.test(image.protocol)&&!image.username&&!image.password&&/\.(?:jpe?g|webp|png|gif|avif)$/i.test(image.pathname))return image.href;
    }catch{}
    throw fail('Mangapill 章节原图地址无效，请重试');
  });
  if(new Set(images).size!==images.length)throw fail('Mangapill 章节图片重复，未按不完整章节采集');
  const title=(document.querySelector('h1')?.textContent?.trim()||document.title.replace(/\s*-\s*Mangapill\s*$/i,'')||'漫画章节').slice(0,200);
  return {kind:'note',url:url.href,title,content:`章节：${title}\n页数：${images.length}\n来源：${url.href}`,images,image_candidates:images.map(image=>[image]),default_image_mode:'group',parser:'mangapill-chapter-v1'};
}
