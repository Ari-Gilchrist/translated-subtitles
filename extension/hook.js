// Runs in the page's own JavaScript context. YouTube's player downloads the
// caption track itself (with the tokens it needs); this hook copies each
// caption response and hands it to the extension's content script.
(() => {
  if (window.__dualSubsHooked) return;
  window.__dualSubsHooked = true;

  const SOURCE = 'dualsubs-hook';
  const buffer = []; // recent responses, replayed if the content script asks

  const isTimedText = (url) => typeof url === 'string' && url.includes('/api/timedtext');
  const absolute = (url) => {
    try { return new URL(url, location.href).href; } catch { return String(url); }
  };

  function publish(url, body) {
    if (!body) return;
    const msg = { source: SOURCE, type: 'timedtext', url: absolute(url), body };
    buffer.push(msg);
    if (buffer.length > 8) buffer.shift();
    window.postMessage(msg, location.origin);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'dualsubs-cs') return;
    if (e.data.type === 'replay') buffer.forEach((m) => window.postMessage(m, location.origin));
  });

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const p = origFetch.apply(this, arguments);
    if (isTimedText(url)) {
      p.then((res) => res.clone().text()).then((t) => publish(url, t)).catch(() => {});
    }
    return p;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__dualSubsUrl = String(url);
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isTimedText(this.__dualSubsUrl)) {
      this.addEventListener('load', () => {
        try {
          let text = null;
          const rt = this.responseType;
          if (rt === '' || rt === 'text') text = this.responseText;
          else if (rt === 'json') text = JSON.stringify(this.response);
          else if (rt === 'arraybuffer') text = new TextDecoder().decode(this.response);
          publish(this.__dualSubsUrl, text);
        } catch { /* ignore */ }
      });
    }
    return origSend.apply(this, arguments);
  };
})();
