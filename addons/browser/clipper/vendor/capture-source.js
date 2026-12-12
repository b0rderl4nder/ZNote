// shared/pixiv-capture.js
function pixivWork(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && /^(?:www\.)?pixiv\.net$/.test(u.hostname) ? u.pathname.match(/^\/(?:[a-z]{2}\/)?artworks\/(\d{1,12})\/?$/)?.[1] || "" : "";
  } catch {
    return "";
  }
}

// shared/youtube.js
function youtubeVideoId(value) {
  try {
    const u = new URL(value);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.port) return "";
    const host = u.hostname.toLowerCase();
    const id = host === "youtu.be" ? u.pathname.slice(1) : ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(host) ? u.pathname === "/watch" ? u.searchParams.get("v") : u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)\/?$/)?.[1] : "";
    return /^[\w-]{11}$/.test(id || "") ? id : "";
  } catch {
    return "";
  }
}

// shared/source-identity.js
function sourceIdentity(value) {
  if (typeof value !== "string" || value.length > 4096) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
  const host = url.hostname;
  const result = (site, id) => id ? { key: site + ":" + id, id } : null;
  if (!url.port) {
    const youtube = youtubeVideoId(url.href);
    if (youtube) return result("youtube", youtube);
    const pixiv = pixivWork(url.href);
    if (pixiv) return result("pixiv-art", pixiv);
    if (/^(?:www\.)?pixiv\.net$/.test(host) && url.pathname === "/novel/show.php") {
      const id = url.searchParams.get("id");
      if (/^\d{1,12}$/.test(id || "")) return result("pixiv-novel", id);
    }
    const x = /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(host) && url.pathname.match(/^\/[\w]+\/status\/(\d{1,40})(?:\/(?:photo|video)\/\d+)?\/?$/);
    if (x) return result("x", x[1]);
    const douyin = /^(?:(?:www|m)\.)?(?:douyin|iesdouyin)\.com$/.test(host);
    if (douyin) {
      const pathId = url.pathname.match(/^\/(?:share\/)?(?:video|note|slides|article)\/(\d{1,30})\/?$/)?.[1];
      const modalId = url.pathname.startsWith("/user/") && url.searchParams.get("modal_id");
      if (pathId || /^\d{1,30}$/.test(modalId || "")) return result("douyin", pathId || modalId);
    }
    const xiaohongshu = /^(?:www\.)?xiaohongshu\.com$/.test(host) && url.pathname.match(/^\/(?:explore|discovery\/item|user\/profile\/[a-f\d]+)\/([a-f\d]{8,40})\/?$/i);
    if (xiaohongshu) return result("xiaohongshu", xiaohongshu[1].toLowerCase());
    const tieba = host === "tieba.baidu.com" && url.pathname.match(/^\/p\/(\d{1,20})\/?$/);
    if (tieba) return result("tieba", tieba[1]);
    if (/^(?:www\.|m\.)?bilibili\.com$/.test(host)) {
      const video = url.pathname.match(/^\/video\/(BV[\da-zA-Z]+|av\d+)\/?$/);
      if (video) return result("bilibili-video", video[1]);
      const opus = url.pathname.match(/^\/opus\/(\d{1,30})\/?$/);
      if (opus) return result("bilibili-opus", opus[1]);
    }
  }
  const extra = [...url.searchParams.keys()].filter((key) => /^(?:utm_\w+|fbclid|gclid)$/i.test(key));
  if (extra.length) for (const key of extra) url.searchParams.delete(key);
  return { key: url.href, id: null };
}
function captureSourceKey(value) {
  const identity = sourceIdentity(value);
  if (!identity) return "";
  const url = new URL(value);
  const gallery = !url.port && /^(?:ex\.moonchan\.xyz|(?:www\.)?(?:e-hentai|exhentai)\.org)$/.test(url.hostname) && url.pathname.match(/^\/g\/(\d+)\/([a-z\d]+)\/?$/i);
  if (gallery) return "eh:" + gallery[1] + ":" + gallery[2].toLowerCase();
  if (identity.key.startsWith("bilibili-video:")) {
    const page = url.searchParams.get("p");
    if (/^[1-9]\d*$/.test(page || "") && page !== "1") return identity.key + ":part:" + page;
  }
  return identity.key;
}
export {
  captureSourceKey
};
