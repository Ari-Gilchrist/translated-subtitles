// Caption parsing and sentence building. Shared by the content script and the tests.
// Output: sentences [{ id, start, end, words: [{ start, end, text }], text }], times in ms.
(function (root) {
  'use strict';

  const SENTENCE_END = /[.!?…。！？]["'»”’)\]]*$/;
  const MAX_WORDS = 28;     // hard cap on sentence length
  const SOFT_WORDS = 16;    // past this, break at the next small pause
  const SOFT_GAP = 350;     // ms pause that counts as "small"
  const HARD_GAP = 1500;    // ms pause that always ends a sentence

  function decodeEntities(s) {
    return s
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  // Normalise every format into "events": { start, dur, segs: [{ text, offset|null }] }
  function toEvents(body) {
    const trimmed = (body || '').trim();
    if (!trimmed) return [];
    if (trimmed[0] === '{') {
      const data = JSON.parse(trimmed);
      return (data.events || [])
        .filter((ev) => Array.isArray(ev.segs))
        .map((ev) => ({
          start: ev.tStartMs || 0,
          dur: ev.dDurationMs || 0,
          segs: ev.segs.map((s) => ({
            text: s.utf8 || '',
            offset: typeof s.tOffsetMs === 'number' ? s.tOffsetMs : null,
          })),
        }));
    }
    const events = [];
    // srv3: <p t="ms" d="ms"><s t="offset">word</s>...</p>
    const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/g;
    let m;
    while ((m = pRe.exec(trimmed))) {
      const attrs = m[1];
      const t = +(attrs.match(/\bt="(\d+)"/) || [])[1] || 0;
      const d = +(attrs.match(/\bd="(\d+)"/) || [])[1] || 0;
      const inner = m[2];
      const segs = [];
      const sRe = /<s\b([^>]*)>([\s\S]*?)<\/s>/g;
      let s;
      while ((s = sRe.exec(inner))) {
        const off = (s[1].match(/\bt="(\d+)"/) || [])[1];
        segs.push({ text: decodeEntities(s[2].replace(/<[^>]+>/g, '')), offset: off != null ? +off : null });
      }
      if (!segs.length) segs.push({ text: decodeEntities(inner.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')), offset: null });
      events.push({ start: t, dur: d, segs });
    }
    if (events.length) return events;
    // Legacy format: <text start="sec" dur="sec">line</text>
    const tRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
    while ((m = tRe.exec(trimmed))) {
      const start = parseFloat((m[1].match(/\bstart="([\d.]+)"/) || [])[1] || '0') * 1000;
      const dur = parseFloat((m[1].match(/\bdur="([\d.]+)"/) || [])[1] || '0') * 1000;
      events.push({ start, dur, segs: [{ text: decodeEntities(decodeEntities(m[2])), offset: null }] });
    }
    return events;
  }

  function cleanWord(t) { return t.replace(/\s+/g, ' ').trim(); }

  // Flatten events into timed words.
  function toWords(events) {
    const wordTimed = events.some((ev) => ev.segs.some((s) => s.offset != null && s.offset > 0));
    const words = [];
    for (const ev of events) {
      const full = ev.segs.map((s) => s.text).join('');
      if (!full.trim()) continue; // pure line-break "append" events
      if (wordTimed) {
        ev.segs.forEach((s, idx) => {
          const segStart = ev.start + (s.offset || 0);
          const next = ev.segs[idx + 1];
          const segEnd = next && next.offset != null ? ev.start + next.offset : ev.start + ev.dur;
          const parts = s.text.split(/\s+/).map(cleanWord).filter(Boolean);
          parts.forEach((p, k) => {
            const a = segStart + ((segEnd - segStart) * k) / parts.length;
            words.push({ start: Math.round(a), end: segEnd, text: p, cueEnd: false });
          });
        });
      } else {
        // Line-timed captions: spread the words across the line by character length.
        const parts = full.split(/\s+/).map(cleanWord).filter(Boolean);
        const total = parts.reduce((n, p) => n + p.length + 1, 0) || 1;
        const dur = ev.dur || 2000;
        let acc = 0;
        parts.forEach((p, k) => {
          words.push({
            start: Math.round(ev.start + (dur * acc) / total),
            end: ev.start + dur,
            text: p,
            cueEnd: k === parts.length - 1,
          });
          acc += p.length + 1;
        });
      }
    }
    words.sort((a, b) => a.start - b.start);
    // Auto-caption events overlap, so their raw end times overshoot. Estimate when
    // each word actually stops being spoken, never past the next word's start.
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const est = Math.min(Math.max(70 * w.text.length + 120, 250), 1000);
      let end = w.cueEnd ? w.end : Math.min(w.end, w.start + est);
      const next = words[i + 1];
      if (next) end = Math.min(end, next.start);
      w.end = Math.max(end, w.start + 1);
    }
    return { words, wordTimed };
  }

  function toSentences(words) {
    const sentences = [];
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      sentences.push({
        id: sentences.length,
        start: cur[0].start,
        end: cur[cur.length - 1].end,
        words: cur.map(({ start, end, text }) => ({ start, end, text })),
        text: cur.map((w) => w.text).join(' '),
      });
      cur = [];
    };
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      cur.push(w);
      const next = words[i + 1];
      if (!next) break;
      const pause = Math.max(next.start - w.end, 0);
      const endsSentence = SENTENCE_END.test(w.text);
      if (
        endsSentence ||
        pause >= HARD_GAP ||
        cur.length >= MAX_WORDS ||
        (cur.length >= SOFT_WORDS && (pause >= SOFT_GAP || w.cueEnd || /[,;:]$/.test(w.text)))
      ) flush();
    }
    flush();
    return sentences;
  }

  function parseCaptions(body) {
    const events = toEvents(body);
    const { words, wordTimed } = toWords(events);
    return { sentences: toSentences(words), wordTimed };
  }

  // Index of the sentence to show at time t (ms), or -1.
  function sentenceAt(sentences, t, linger = 2000) {
    let lo = 0, hi = sentences.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sentences[mid].start <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (idx < 0) return -1;
    const s = sentences[idx];
    const next = sentences[idx + 1];
    if (t <= s.end + linger || (next && t < next.start && t - s.end < linger)) return idx;
    return -1;
  }

  const api = { parseCaptions, sentenceAt, _toEvents: toEvents, _toWords: toWords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DualSubsCaptions = api;
})(typeof self !== 'undefined' ? self : this);
