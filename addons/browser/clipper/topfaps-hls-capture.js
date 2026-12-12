// The site's signed playlist is single-use. Keep the response the player already read.
(() => {
  if (!/^topfaps\.com$/i.test(location.hostname.replace(/^www\./, ''))) return;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        const url = new URL(this.responseURL);
        if (this.status !== 200 || url.origin !== location.origin || !/^\/m3u8\/\d+\.m3u8$/.test(url.pathname)) return;
        const publish = playlist => {
          if (typeof playlist !== 'string' || playlist.length > 2 * 1024 * 1024 || !playlist.trimStart().startsWith('#EXTM3U')) return;
          window.postMessage({ source: 'znote-topfaps-hls-v1', url: url.href, playlist }, location.origin);
        };
        if (typeof this.response === 'string') publish(this.response);
        else if (this.response instanceof ArrayBuffer) publish(new TextDecoder().decode(this.response));
        else if (this.response instanceof Blob) this.response.text().then(publish).catch(() => {});
      } catch {}
    }, { once: true });
    return originalSend.apply(this, args);
  };
})();
