// Content script: receives caption tracks, asks the service worker for
// translations, and draws the dual-subtitle overlay on the YouTube player.
(() => {
  'use strict';
  const C = self.DualSubsCaptions;
  const BATCH = 40;        // lines per Claude request
  const CONTEXT = 6;       // context lines sent before and after each batch
  const CONCURRENCY = 2;   // parallel requests

  let settings = {
    enabled: true, showTranslation: true, highlightColor: '#b9a4ff', autoCaptions: true, pauseOnHover: true, fontScale: 1, srcScale: null, trScale: null,
    engine: 'google', targetLang: 'en', model: 'claude-haiku-5-5', effort: 'low', apiKey: '',
  };
  let state = null;        // the caption track currently in use
  let videoId = null;
  let ui = null;
  let shown = { idx: -2, trText: null, saidCount: -1 };

  // ---------- helpers ----------
  function getVideoId() {
    if (location.pathname !== '/watch') return null;
    return new URLSearchParams(location.search).get('v');
  }
  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, error: 'No response' });
        });
      } catch (e) {
        resolve({ ok: false, error: 'Extension was updated. Reload this page.' });
      }
    });
  }
  function videoTitle() {
    const h = document.querySelector('h1.ytd-watch-metadata, #title h1');
    return ((h && h.textContent) || document.title.replace(/ - YouTube$/, '')).trim();
  }

  // ---------- settings ----------
  chrome.storage.local.get(Object.keys(settings), (s) => {
    settings = { ...settings, ...s };
    applyStyle();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const prev = { ...settings };
    for (const [k, v] of Object.entries(changes)) if (k in settings) settings[k] = v.newValue;
    applyStyle();
    const retranslate = ['targetLang', 'model', 'engine', 'effort', 'apiKey'].some((k) => prev[k] !== settings[k]);
    if (state && retranslate) restartTranslation();
    else if (state && settings.showTranslation && !prev.showTranslation) pump(); // fetch what was skipped
    if (prev.enabled !== settings.enabled && settings.enabled && !state) maybeTurnOnCaptions();
  });

  // ---------- caption capture ----------
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'dualsubs-hook') return;
    if (e.data.type === 'timedtext') handleTrack(e.data.url, e.data.body);
  });
  window.postMessage({ source: 'dualsubs-cs', type: 'replay' }, location.origin);

  function handleTrack(url, body) {
    let u;
    try { u = new URL(url); } catch { return; }
    const p = u.searchParams;
    if (p.get('tlang')) return; // YouTube's own auto-translation, not the original
    const vid = getVideoId();
    if (!vid || p.get('v') !== vid) return;
    const lang = p.get('lang') || '';
    const kind = p.get('kind') || '';
    const trackKey = [vid, lang, kind, p.get('name') || ''].join('|');
    if (state && state.trackKey === trackKey) return;

    let parsed;
    try { parsed = C.parseCaptions(body); } catch (e) { return; }
    if (!parsed.sentences.length) return;

    state = {
      trackKey, videoId: vid, lang, auto: kind === 'asr',
      sentences: parsed.sentences, wordTimed: parsed.wordTimed,
      translations: new Map(), batches: [], active: 0, halted: false, gen: 0,
    };
    shown = { idx: -2, trText: null, saidCount: -1 };
    restartTranslation();
  }

  // ---------- translation ----------

  async function restartTranslation() {
    if (!state) return;
    const gen = ++state.gen;
    state.translations = new Map();
    state.halted = false;
    state.noticeShown = false;
    state.failures = 0;
    state.active = 0;
    shown.trText = null;
    const n = state.sentences.length;
    state.batches = [];
    for (let i = 0; i < n; i += BATCH) state.batches.push({ from: i, to: Math.min(i + BATCH, n), status: 'todo' });

    const res = await send({ type: 'getCache', cacheBase: state.trackKey });
    if (gen !== state.gen) return;
    if (res.ok) for (const [k, v] of Object.entries(res.result)) state.translations.set(+k, v);
    for (const b of state.batches) {
      let complete = true;
      for (let i = b.from; i < b.to; i++) if (!state.translations.has(i)) { complete = false; break; }
      if (complete) b.status = 'done';
    }
    pump();
  }

  function currentIndex() {
    const v = getVideo();
    if (!v || !state) return 0;
    const t = v.currentTime * 1000;
    let idx = 0;
    while (idx < state.sentences.length - 1 && state.sentences[idx + 1].start <= t) idx++;
    return idx;
  }

  function nextBatch() {
    const todo = state.batches.filter((b) => b.status === 'todo');
    if (!todo.length) return null;
    const cur = currentIndex();
    // Prefer the batch being watched, then what comes next, then earlier parts.
    return todo.find((b) => cur >= b.from && cur < b.to)
      || todo.find((b) => b.from >= cur)
      || todo[0];
  }

  function pump() {
    // With the translation line off, don't send anything (and don't spend Claude credit).
    if (!state || state.halted || !settings.showTranslation) return;
    while (state.active < CONCURRENCY) {
      const b = nextBatch();
      if (!b) return;
      runBatch(b);
    }
  }

  async function runBatch(b) {
    const s = state;
    const gen = s.gen;
    b.status = 'running';
    s.active++;
    const lines = s.sentences.slice(b.from, b.to).map((x) => ({ i: x.id, text: x.text }));
    const before = s.sentences.slice(Math.max(0, b.from - CONTEXT), b.from).map((x) => x.text);
    const after = s.sentences.slice(b.to, b.to + CONTEXT).map((x) => x.text);
    const res = await send({
      type: 'translate', cacheBase: s.trackKey, title: videoTitle(),
      sourceLang: s.lang, lines, before, after,
    });
    if (s !== state || gen !== s.gen) return;
    s.active--;
    if (res.ok) {
      for (const [k, v] of Object.entries(res.result.translations)) s.translations.set(+k, v);
      b.status = 'done';
      if (res.result.notice && !s.noticeShown) {
        s.noticeShown = true;
        showStatus(res.result.notice, 10000);
      }
    } else {
      // Both engines failed (e.g. offline or rate-limited). Retry this batch later.
      b.status = 'todo';
      s.failures = (s.failures || 0) + 1;
      showStatus(res.error, 8000);
      if (s.failures >= 6) s.halted = true;
      else { setTimeout(pump, 5000 * s.failures); return; }
    }
    pump();
  }

  // ---------- auto-enable captions ----------
  let ccTimer = null;
  function maybeTurnOnCaptions() {
    clearTimeout(ccTimer);
    let tries = 0;
    const attempt = () => {
      const vid = getVideoId();
      if (!vid || !settings.enabled || !settings.autoCaptions) return;
      if (state && state.videoId === vid) return;
      const btn = document.querySelector('#movie_player .ytp-subtitles-button');
      if (btn && btn.getAttribute('aria-pressed') === 'false' && btn.offsetParent !== null) {
        btn.click();
        return;
      }
      if (btn && btn.getAttribute('aria-pressed') === 'true') return;
      if (++tries < 12) ccTimer = setTimeout(attempt, 1000);
    };
    ccTimer = setTimeout(attempt, 1500);
  }

  // ---------- overlay ----------
  function getPlayer() { return document.querySelector('#movie_player'); }
  function getVideo() { return document.querySelector('#movie_player video') || document.querySelector('video'); }

  function ensureUI() {
    const player = getPlayer();
    if (!player) return null;
    if (ui && ui.root.isConnected && ui.root.parentNode === player) return ui;
    const root = document.createElement('div');
    root.className = 'fsub-overlay fsub-hidden';
    // Built with DOM calls: YouTube enforces Trusted Types, which blocks innerHTML.
    const box = document.createElement('div');
    box.className = 'fsub-box';
    const srcEl = document.createElement('div');
    srcEl.className = 'fsub-src';
    const trEl = document.createElement('div');
    trEl.className = 'fsub-tr';
    const tipEl = document.createElement('div');
    tipEl.className = 'fsub-tip fsub-hidden';
    box.append(srcEl, trEl, tipEl);
    srcEl.addEventListener('mouseover', (e) => {
      if (e.target.tagName === 'SPAN' && e.target.parentNode === srcEl) showWordTip(e.target);
    });
    srcEl.addEventListener('mouseleave', hideWordTip);
    box.addEventListener('mouseenter', pauseForHover);
    box.addEventListener('mouseleave', resumeAfterHover);
    root.appendChild(box);
    const statusEl = document.createElement('div');
    statusEl.className = 'fsub-status fsub-hidden';
    player.appendChild(root);
    player.appendChild(statusEl);
    ui = { root, src: srcEl, tr: trEl, tip: tipEl, status: statusEl, spans: [] };
    applyStyle();
    shown = { idx: -2, trText: null, saidCount: -1 };
    return ui;
  }

  function applyStyle() {
    if (!ui) return;
    const color = /^#[0-9a-f]{6}$/i.test(settings.highlightColor || '') ? settings.highlightColor : '#b9a4ff';
    ui.root.style.setProperty('--fsub-said', color);
    // srcScale/trScale replace the older single fontScale; fall back to it if unset.
    const base = settings.fontScale || 1;
    ui.root.style.setProperty('--fsub-src-scale', String(settings.srcScale || base));
    ui.root.style.setProperty('--fsub-tr-scale', String(settings.trScale || base));
  }

  let statusTimer = null;
  function showStatus(text, ms = 6000) {
    const u = ensureUI();
    if (!u) return;
    u.status.textContent = `Dual Subtitles: ${text}`;
    u.status.classList.remove('fsub-hidden');
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => u.status.classList.add('fsub-hidden'), ms);
  }

  function setVisible(on) {
    document.documentElement.classList.toggle('fsub-active', on);
    if (ui) ui.root.classList.toggle('fsub-hidden', !on);
  }

  // ---------- N shows / hides the translation line ----------
  // Plain N only: YouTube uses Shift+N for "next video" and M for mute.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'n' && e.key !== 'N') return;
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    const el = e.target;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return; // typing
    if (!settings.enabled || !state || state.videoId !== getVideoId()) return;
    const on = !settings.showTranslation;
    chrome.storage.local.set({ showTranslation: on });
    showStatus(on ? 'Translation on' : 'Translation off (press N to show)', 1500);
  }, true);

  // ---------- pause while hovering the subtitles ----------
  let hoverPaused = null; // the video we paused, so we only resume what we paused

  function pauseForHover() {
    if (!settings.pauseOnHover) return;
    const v = getVideo();
    if (!v || v.paused) return;
    v.pause();
    hoverPaused = v;
    // If the viewer starts playback themselves while hovering, leave it to them.
    v.addEventListener('play', () => { hoverPaused = null; }, { once: true });
  }

  function resumeAfterHover() {
    const v = hoverPaused;
    hoverPaused = null;
    if (v && v.isConnected && v.paused) v.play().catch(() => {});
  }

  // ---------- hover word translation ----------
  const wordCache = new Map(); // "src|target|word" -> Promise<{main, senses}>
  let tipFor = null;

  function cleanWord(text) {
    return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  }

  function lookupWord(word) {
    const key = `${state.lang}|${settings.targetLang}|${word.toLowerCase()}`;
    if (!wordCache.has(key)) {
      const p = send({ type: 'translateWord', word, sourceLang: state.lang }).then((res) => {
        if (!res.ok) wordCache.delete(key); // let a later hover retry
        return res;
      });
      wordCache.set(key, p);
    }
    return wordCache.get(key);
  }

  function fillTip(word, res) {
    const tip = ui.tip;
    tip.textContent = '';
    const head = document.createElement('div');
    head.className = 'fsub-tip-main';
    if (!res) head.textContent = '…';
    else if (!res.ok) head.textContent = 'No translation';
    else head.textContent = res.result.main || word;
    tip.appendChild(head);
    if (res && res.ok) {
      for (const s of res.result.senses) {
        const line = document.createElement('div');
        line.className = 'fsub-tip-alt';
        line.textContent = s.pos ? `${s.pos}: ${s.terms.join(', ')}` : s.terms.join(', ');
        tip.appendChild(line);
      }
    }
  }

  function positionTip(span) {
    ui.tip.style.left = `${span.offsetLeft + span.offsetWidth / 2}px`;
    ui.tip.style.top = `${span.offsetTop}px`;
  }

  async function showWordTip(span) {
    if (!ui || !state) return;
    const word = cleanWord(span.textContent);
    if (!word) return hideWordTip();
    tipFor = span;
    span.classList.add('fsub-hover');
    for (const s of ui.spans) if (s !== span) s.classList.remove('fsub-hover');
    fillTip(word, null);
    ui.tip.classList.remove('fsub-hidden');
    positionTip(span);
    const res = await lookupWord(word);
    if (tipFor !== span) return;
    fillTip(word, res);
    positionTip(span);
  }

  function hideWordTip() {
    tipFor = null;
    if (!ui) return;
    ui.tip.classList.add('fsub-hidden');
    for (const s of ui.spans) s.classList.remove('fsub-hover');
  }

  function renderSentence(idx) {
    const s = state.sentences[idx];
    hideWordTip();
    ui.src.textContent = '';
    ui.spans = s.words.map((w, j) => {
      const span = document.createElement('span');
      span.textContent = w.text;
      ui.src.appendChild(span);
      if (j < s.words.length - 1) ui.src.appendChild(document.createTextNode(' '));
      return span;
    });
    shown.idx = idx;
    shown.trText = null;
    shown.saidCount = -1;
  }

  function tick() {
    try { frame(); } catch (e) { /* keep the loop alive */ }
    requestAnimationFrame(tick);
  }

  function frame() {
    const vid = getVideoId();
    if (vid !== videoId) {
      videoId = vid;
      if (!state || state.videoId !== vid) state = null;
      shown = { idx: -2, trText: null, saidCount: -1 };
      if (vid) maybeTurnOnCaptions();
    }
    const player = getPlayer();
    const ccBtn = player && player.querySelector('.ytp-subtitles-button');
    const ccOn = !ccBtn || ccBtn.getAttribute('aria-pressed') !== 'false';
    const ad = player && player.classList.contains('ad-showing');
    if (!settings.enabled || !state || !vid || state.videoId !== vid || !ccOn || ad) {
      setVisible(false);
      return;
    }
    if (!ensureUI()) return;
    const video = getVideo();
    if (!video) return;
    const t = video.currentTime * 1000;
    const idx = C.sentenceAt(state.sentences, t);
    if (idx < 0) { setVisible(false); shown.idx = -1; return; }
    setVisible(true);
    if (idx !== shown.idx) renderSentence(idx);

    // Colour the words that have already been spoken.
    const words = state.sentences[idx].words;
    let said = 0;
    while (said < words.length && words[said].start <= t) said++;
    if (said !== shown.saidCount) {
      ui.spans.forEach((sp, j) => sp.classList.toggle('fsub-said', j < said));
      shown.saidCount = said;
    }

    const tr = state.translations.get(idx);
    const trText = !settings.showTranslation ? '' : tr != null ? tr : (state.halted ? '' : '…');
    if (trText !== shown.trText) {
      ui.tr.textContent = trText;
      ui.tr.classList.toggle('fsub-pending', tr == null);
      shown.trText = trText;
    }
  }

  requestAnimationFrame(tick);
})();
