// Service worker: runs translations (Google free endpoint or Claude API) and caches them.
importScripts('shared.js');
const { langName, langCode } = self.DualSubsShared;

const CLAUDE_URL = 'https://api.anthropic.com/v1/messages';
const GOOGLE_URL = 'https://translate.googleapis.com/translate_a/single';
const CACHE_VERSION = 'v5'; // v5: drops Claude lines that came back untranslated

const DEFAULTS = {
  engine: 'google',
  apiKey: '',
  model: 'claude-haiku-5-5',
  targetLang: 'en',
  effort: 'low',
  enabled: true,
  autoCaptions: true,
  pauseOnHover: true,
  showTranslation: true,
  highlightColor: '#b9a4ff',
  fontScale: 1,
  srcScale: null,
  trScale: null,
};

async function getSettings() {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  s.targetLang = langCode(s.targetLang);
  return s;
}

// Which engine actually serves a request, and the cache bucket for it.
function engineId(s) {
  return s.engine === 'claude' && s.apiKey ? `claude:${s.model}:${s.effort}` : 'google';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retryable = (msg, status) => Object.assign(new Error(msg), { status, retryable: true });

// ---------------------------------------------------------------- Google (free)

async function googleRequest(texts, tl) {
  const q = texts.join('\n');
  const url = `${GOOGLE_URL}?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`;
  let res;
  try { res = await fetch(url); } catch { throw retryable('Network error reaching Google Translate'); }
  if (res.status === 429) throw retryable('Google Translate rate limit (429). Slowing down.', 429);
  if (!res.ok) throw retryable(`Google Translate error ${res.status}`, res.status);
  const data = await res.json();
  return (data[0] || []).map((seg) => (seg && seg[0]) || '').join('');
}

async function googleChunk(texts, tl) {
  const joined = await googleRequest(texts, tl);
  const parts = joined.split('\n').map((p) => p.trim());
  if (parts.length === texts.length) return parts;
  // Line count drifted: translate one by one so every line stays aligned.
  const out = [];
  for (const t of texts) out.push((await googleRequest([t], tl)).replace(/\s*\n\s*/g, ' ').trim());
  return out;
}

async function translateGoogle(lines, tl) {
  const out = {};
  let chunk = [];
  let size = 0;
  const flush = async () => {
    if (!chunk.length) return;
    const res = await googleChunk(chunk.map((l) => l.text), tl);
    chunk.forEach((l, k) => { out[l.i] = res[k]; });
    chunk = [];
    size = 0;
  };
  for (const line of lines) {
    const len = encodeURIComponent(line.text).length + 3;
    if (size + len > 4500) await flush();
    chunk.push(line);
    size += len;
  }
  await flush();
  return out;
}

// Single-word lookup for hover: Google's dictionary data gives a main
// translation plus alternatives by part of speech. Free, so hovering never costs tokens.
async function translateWord(msg) {
  const s = await getSettings();
  const sl = (msg.sourceLang || 'auto').split('-')[0] === s.targetLang.split('-')[0] ? 'auto' : msg.sourceLang || 'auto';
  const url = `${GOOGLE_URL}?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(s.targetLang)}`
    + `&dt=t&dt=bd&q=${encodeURIComponent(msg.word)}`;
  const data = await withRetries(async () => {
    let res;
    try { res = await fetch(url); } catch { throw retryable('Network error reaching Google Translate'); }
    if (!res.ok) throw retryable(`Google Translate error ${res.status}`, res.status);
    return res.json();
  });
  const main = (data[0] || []).map((seg) => (seg && seg[0]) || '').join('').trim();
  const senses = (Array.isArray(data[1]) ? data[1] : [])
    .filter((d) => Array.isArray(d) && Array.isArray(d[1]))
    .map((d) => ({ pos: d[0] || '', terms: d[1].filter((t) => t && t.toLowerCase() !== main.toLowerCase()).slice(0, 3) }))
    .filter((d) => d.terms.length)
    .slice(0, 2);
  return { main, senses };
}

// ---------------------------------------------------------------- Claude

const TOOL = {
  name: 'submit_translations',
  description: 'Submit the translation of every numbered subtitle line.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      translations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            i: { type: 'integer', description: 'Line number from the input' },
            t: { type: 'string', description: 'That line translated into the target language (never the original language)' },
          },
          required: ['i', 't'],
          additionalProperties: false,
        },
      },
    },
    required: ['translations'],
    additionalProperties: false,
  },
};

function buildPrompt({ targetLang, sourceLang, title, before, lines, after, retry }) {
  const system = [
    `You translate YouTube subtitles into ${targetLang} for a language learner watching the video.`,
    'Rules:',
    '- Translate each numbered line separately and keep its number. Never merge, split, skip or reorder lines.',
    '- The captions are often auto-generated: expect missing punctuation and speech-recognition errors. Use the surrounding lines and the video title to work out what was actually said, then translate that.',
    `- Every translation must be written in ${targetLang}. Never return the original-language text, not even a corrected version of it.`,
    '- Use context to pick the right sense of ambiguous words (e.g. German "Gericht" is "court" when the talk is about lawyers, "dish" when it is about food).',
    '- Render slang, idioms and colloquial speech with natural equivalents in the target language, not word-for-word.',
    '- Keep translations about as short as the originals so they can be read at speaking speed.',
    '- If a line is already in the target language, return it unchanged.',
    `- Return the result by calling the ${TOOL.name} tool exactly once with every line.`,
    ...(retry ? [`These lines came back untranslated or missing last time. Translate each one into ${targetLang}.`] : []),
  ].join('\n');

  const parts = [];
  if (title) parts.push(`Video title: ${title}`);
  if (sourceLang) parts.push(`Caption language code: ${sourceLang}`);
  if (before.length) parts.push(`Earlier lines (context only, do not translate):\n${before.join('\n')}`);
  parts.push(`Lines to translate (JSON):\n${JSON.stringify(lines.map((l) => ({ i: l.i, text: l.text })))}`);
  if (after.length) parts.push(`Following lines (context only, do not translate):\n${after.join('\n')}`);
  parts.push(`Write every "t" value in ${targetLang}.`);
  return { system, user: parts.join('\n\n') };
}

function extractJson(text) {
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  for (let end = text.length; end > start; end--) {
    try { return JSON.parse(text.slice(start, end)); } catch { /* keep trimming */ }
  }
  return null;
}

function parseClaude(data) {
  const blocks = data.content || [];
  const tool = blocks.find((b) => b.type === 'tool_use' && b.name === TOOL.name);
  let list = tool && tool.input && tool.input.translations;
  if (!list) {
    const parsed = extractJson(blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
    list = Array.isArray(parsed) ? parsed : parsed && parsed.translations;
  }
  if (!Array.isArray(list)) throw retryable('Claude returned no translations');
  const out = {};
  for (const item of list) if (item && Number.isInteger(item.i) && typeof item.t === 'string') out[item.i] = item.t;
  return out;
}

async function callClaude(s, system, user, opts = {}) {
  const body = { model: s.model, max_tokens: opts.maxTokens || 16000, system, messages: [{ role: 'user', content: user }] };
  if (!opts.noTools) {
    body.tools = [opts.noStrict ? { ...TOOL, strict: undefined } : TOOL];
    body.tool_choice = { type: 'auto' };
  }
  if (s.effort && s.effort !== 'default' && !opts.noEffort) body.output_config = { effort: s.effort };

  let res;
  try {
    res = await fetch(CLAUDE_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': s.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw retryable('Network error reaching api.anthropic.com');
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch { /* ignore */ }
    // Older models reject newer options: retry once without them.
    if (res.status === 400 && body.output_config && /output_config|effort/i.test(msg)) return callClaude(s, system, user, { ...opts, noEffort: true });
    if (res.status === 400 && !opts.noStrict && /strict/i.test(msg)) return callClaude(s, system, user, { ...opts, noStrict: true });
    const err = new Error(`Claude API ${res.status}: ${msg}`);
    err.status = res.status;
    err.retryable = res.status === 429 || res.status === 529 || res.status >= 500;
    throw err;
  }
  const data = await res.json();
  if (data.usage) recordUsage(s.model, data.usage);
  return data;
}

// Claude occasionally skips a line, or "corrects" a garbled caption and forgets
// to translate it. Spot both by comparing each translation with its source line.
const langBase = (code) => {
  const b = String(code || '').toLowerCase().split(/[-_]/)[0];
  return b === 'iw' ? 'he' : b; // YouTube says iw for Hebrew, Chrome says he
};
const wordsOf = (t) => t.toLowerCase().match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu) || [];
function looksUntranslated(src, tr) {
  const a = new Set(wordsOf(src));
  const b = new Set(wordsOf(tr));
  if (!b.size) return false;
  // Copied word for word, at any length ("Letztes Angebot." -> "Letztes Angebot.").
  // A name or "OK" that really is the same gets one extra lookup, then is kept.
  if (wordsOf(src).join(' ') === wordsOf(tr).join(' ')) return true;
  if (a.size < 3) return false; // too short to judge partial overlap
  let same = 0;
  for (const w of b) if (a.has(w)) same++;
  return same / b.size >= 0.6;
}

// Catches rewordings the word check misses ("Was heißt das?" -> "Was soll das heißen?").
// Chrome's detector is shaky on short lines, so it only counts when it names the
// caption language itself: a wrong guess like "Final offer." -> Luxembourgish is ignored.
async function inSourceLanguage(text, sourceLang) {
  try {
    const r = await chrome.i18n.detectLanguage(text);
    const top = r && r.languages && r.languages[0];
    return !!top && langBase(top.language) === langBase(sourceLang);
  } catch {
    return false;
  }
}

async function translateClaude(msg, s) {
  const targetLang = langName(s.targetLang);
  const ask = async (lines, retry) => {
    const { system, user } = buildPrompt({ ...msg, lines, targetLang, retry });
    return parseClaude(await callClaude(s, system, user));
  };
  const checkLang = !!langBase(msg.sourceLang) && langBase(msg.sourceLang) !== langBase(s.targetLang);
  const ok = async (l, t) => t != null
    && !(checkLang && (looksUntranslated(l.text, t) || await inSourceLanguage(t, msg.sourceLang)));
  const failed = async (out, lines) => {
    const good = await Promise.all(lines.map((l) => ok(l, out[l.i])));
    return lines.filter((_, k) => !good[k]);
  };

  const out = await ask(msg.lines, false);
  let redo = await failed(out, msg.lines);
  if (!redo.length) return out;

  // Ask Claude once more for just those lines, then fall back to Google.
  try {
    const again = await ask(redo, true);
    for (const l of redo) if (await ok(l, again[l.i])) out[l.i] = again[l.i];
  } catch { /* use Google below */ }
  redo = await failed(out, redo);
  if (redo.length) {
    try { Object.assign(out, await withRetries(() => translateGoogle(redo, s.targetLang))); } catch { /* keep what we have */ }
  }
  return out;
}

// ---------------------------------------------------------------- usage + cache

let usageChain = Promise.resolve();
function recordUsage(model, usage) {
  usageChain = usageChain.then(async () => {
    const { usage: u = {} } = await chrome.storage.local.get('usage');
    const m = u[model] || { input: 0, output: 0, requests: 0 };
    m.input += (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
    m.output += usage.output_tokens || 0;
    m.requests += 1;
    u[model] = m;
    await chrome.storage.local.set({ usage: u });
  }).catch(() => {});
}

const cacheName = (base, engine, tl) => `cache:${CACHE_VERSION}:${base}|${tl}|${engine}`;
const cacheLocks = {};
function saveToCache(k, result) {
  cacheLocks[k] = (cacheLocks[k] || Promise.resolve()).then(async () => {
    const got = await chrome.storage.local.get(k);
    const entry = got[k] || { t: {}, at: 0 };
    Object.assign(entry.t, result);
    entry.at = Date.now();
    await chrome.storage.local.set({ [k]: entry });
  }).catch(() => {});
  return cacheLocks[k];
}

async function getCache(base) {
  const s = await getSettings();
  const k = cacheName(base, engineId(s), s.targetLang);
  const got = await chrome.storage.local.get(k);
  return (got[k] && got[k].t) || {};
}

async function clearCache() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith('cache:'));
  if (keys.length) await chrome.storage.local.remove(keys);
  return keys.length;
}

// ---------------------------------------------------------------- dispatch

async function withRetries(fn) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await fn(); } catch (e) {
      last = e;
      if (!e.retryable) break;
      await sleep(1500 * (attempt + 1) ** 2);
    }
  }
  throw last;
}

async function translateBatch(msg) {
  const s = await getSettings();
  let engine = engineId(s);
  let notice = null;
  if (s.engine === 'claude' && !s.apiKey) notice = 'No Claude API key set, so using free Google Translate.';

  let result;
  if (engine !== 'google') {
    try {
      result = await withRetries(() => translateClaude(msg, s));
    } catch (e) {
      // Bad key, no credits, unknown model, outage: keep subtitles going with the free engine.
      notice = `${e.message}. Using free Google Translate for now.`;
      engine = 'google';
    }
  }
  if (!result) result = await withRetries(() => translateGoogle(msg.lines, s.targetLang));
  await saveToCache(cacheName(msg.cacheBase, engine, s.targetLang), result);
  return { translations: result, engine, notice };
}

async function testKey() {
  const s = await getSettings();
  if (!s.apiKey) throw new Error('No API key entered');
  const data = await callClaude(s, 'Reply with the single word OK.', 'Test', { noTools: true, maxTokens: 2000 });
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  return `Key works with ${s.model}${text ? ` (reply: "${text.slice(0, 40)}")` : ''}`;
}

// Drop translations cached by older versions.
chrome.runtime.onInstalled.addListener(async () => {
  const all = await chrome.storage.local.get(null);
  const old = Object.keys(all).filter((k) => k.startsWith('cache:') && !k.startsWith(`cache:${CACHE_VERSION}:`));
  if (old.length) await chrome.storage.local.remove(old);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    translate: () => translateBatch(msg),
    translateWord: () => translateWord(msg),
    getCache: () => getCache(msg.cacheBase),
    clearCache: () => clearCache(),
    testKey: () => testKey(),
  };
  const h = handlers[msg && msg.type];
  if (!h) return false;
  h().then((result) => sendResponse({ ok: true, result }))
    .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true; // async response
});
