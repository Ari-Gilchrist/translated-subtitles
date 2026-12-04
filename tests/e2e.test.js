// End-to-end test: loads the unpacked extension in Chromium against a mocked
// YouTube watch page, a mocked Google Translate endpoint and a mocked Claude API.
// Run: npm run test:e2e   (needs `npx playwright install chromium` once)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

const EXT = path.resolve(__dirname, '../extension');
const VIDEO = fs.readFileSync(path.join(__dirname, 'fixtures', 'test.webm'));

// Auto-generated captions in YouTube's json3 format (per-word offsets).
const json3 = {
  events: [
    { tStartMs: 0, dDurationMs: 60000, id: 1 },
    { tStartMs: 1000, dDurationMs: 4000, wWinId: 1, segs: [
      { utf8: 'Ey' }, { utf8: ' warum', tOffsetMs: 400 }, { utf8: ' holst', tOffsetMs: 900 },
      { utf8: ' du', tOffsetMs: 1300 }, { utf8: ' mein', tOffsetMs: 1700 }, { utf8: ' Anwalt', tOffsetMs: 2100 }, { utf8: ' mit?', tOffsetMs: 2600 } ] },
    { tStartMs: 4200, dDurationMs: 4000, wWinId: 1, segs: [
      { utf8: 'ich' }, { utf8: ' habe', tOffsetMs: 300 }, { utf8: ' noch', tOffsetMs: 600 }, { utf8: ' ein', tOffsetMs: 900 },
      { utf8: ' Gericht', tOffsetMs: 1200 }, { utf8: ' nachher.', tOffsetMs: 1700 } ] },
    { tStartMs: 9000, dDurationMs: 2000, wWinId: 1, segs: [{ utf8: 'Letztes' }, { utf8: ' Angebot.', tOffsetMs: 500 }] },
  ],
};

const PAGE = `<!doctype html><html><head><title>Test Video - YouTube</title></head><body style="margin:0;background:#0f0f0f">
<div id="movie_player" class="html5-video-player" style="position:relative;width:854px;height:480px;background:#000">
  <video muted playsinline style="width:100%;height:100%"></video>
  <div class="ytp-caption-window-container" id="native">NATIVE CAPTIONS</div>
  <button class="ytp-subtitles-button" aria-pressed="false" style="position:absolute;right:8px;bottom:8px">CC</button>
</div>
<h1 class="ytd-watch-metadata" style="color:#fff;font:20px Roboto,Arial">Mein Anwalt Sketch</h1>
<script>
  // Blob URL so the test can seek without HTTP range support.
  fetch('/test.webm').then(r => r.blob()).then(b => { document.querySelector('video').src = URL.createObjectURL(b); });
  document.querySelector('.ytp-subtitles-button').addEventListener('click', function () {
    this.setAttribute('aria-pressed', 'true');
    const x = new XMLHttpRequest();
    x.open('GET', '/api/timedtext?v=TESTVID01&lang=de&kind=asr&fmt=json3&pot=abc');
    x.send();
    // A YouTube auto-translated track: the extension must ignore it.
    fetch('/api/timedtext?v=TESTVID01&lang=de&kind=asr&fmt=json3&tlang=en&pot=abc');
  });
</script></body></html>`;

const until = (page, fn, arg, timeout = 10000) => page.waitForFunction(fn, arg, { timeout });
const text = (page, sel) => page.evaluate((s) => (document.querySelector(s) || {}).textContent, sel);

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'fsub-')), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 870, height: 540 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });

  const googleCalls = [];
  const wordCalls = [];
  await ctx.route('https://translate.googleapis.com/**', (route) => {
    const u = new URL(route.request().url());
    if (u.searchParams.getAll('dt').includes('bd')) {
      const w = u.searchParams.get('q');
      wordCalls.push(u);
      return route.fulfill({ json: [[[w === 'Anwalt' ? 'lawyer' : `W: ${w}`, w]], w === 'Anwalt' ? [['noun', ['lawyer', 'attorney', 'counsel']]] : null, 'de'] });
    }
    googleCalls.push(u);
    const lines = u.searchParams.get('q').split('\n');
    const out = lines.map((l) => (l.includes('Gericht') ? 'I still have a dish later.' : `G: ${l}`)).join('\n');
    route.fulfill({ json: [[[out, u.searchParams.get('q'), null, null, 3]], null, 'de'] });
  });

  const claudeCalls = [];
  await ctx.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    const body = JSON.parse(req.postData());
    claudeCalls.push({ headers: req.headers(), body });
    if (req.headers()['x-api-key'] === 'sk-ant-api03-BAD') {
      return route.fulfill({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } });
    }
    if (!body.tools) return route.fulfill({ json: { content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 10, output_tokens: 1 } } });
    const lines = JSON.parse(body.messages[0].content.match(/Lines to translate \(JSON\):\n(\[.*\])/)[1]);
    // First pass reproduces a real failure: the garbled line comes back "corrected" but still in German.
    const retry = body.system.includes('untranslated or missing');
    // A short line comes back copied unchanged.
    const translations = lines.map((l) => ({ i: l.i, t: l.text.includes('Gericht') ? 'I have a court date later.'
      : l.text.includes('Angebot') ? (retry ? 'Final offer.' : l.text)
        // Reworded German sharing few words with the original: only language detection catches this.
        : retry ? 'Hey, why are you bringing my lawyer?' : 'Wieso nimmst du denn deinen Rechtsanwalt mit?' }));
    route.fulfill({ json: {
      content: [{ type: 'tool_use', id: 't1', name: 'submit_translations', input: { translations } }],
      usage: { input_tokens: 500, output_tokens: 120 },
    } });
  });

  await ctx.route('https://www.youtube.com/**', (route) => {
    const url = route.request().url();
    if (url.includes('/api/timedtext')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(json3) });
    if (url.endsWith('/test.webm')) return route.fulfill({ contentType: 'video/webm', body: VIDEO });
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });

  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const setSettings = (s) => sw.evaluate((x) => chrome.storage.local.set(x), s);
  const extId = sw.url().split('/')[2];

  // ---- 1. Default: free Google engine, no key
  const page = await ctx.newPage();
  await page.goto('https://www.youtube.com/watch?v=TESTVID01');
  await page.waitForSelector('.fsub-overlay', { state: 'attached', timeout: 10000 });
  await until(page, () => document.querySelector('video').readyState >= 1);
  await page.evaluate(() => { document.querySelector('video').currentTime = 2.0; });
  await until(page, () => ((document.querySelector('.fsub-tr') || {}).textContent || '').startsWith('G:'));
  const s1 = await page.evaluate(() => ({
    nativeHidden: getComputedStyle(document.getElementById('native')).display === 'none',
    src: document.querySelector('.fsub-src').textContent,
    said: [...document.querySelectorAll('.fsub-src span.fsub-said')].map((s) => s.textContent),
    tr: document.querySelector('.fsub-tr').textContent,
  }));
  console.log('google @2.0s', s1);
  assert(s1.nativeHidden);
  assert.strictEqual(s1.src, 'Ey warum holst du mein Anwalt mit?');
  assert.deepStrictEqual(s1.said, ['Ey', 'warum', 'holst']);
  assert.strictEqual(googleCalls.length, 1, 'one Google request for the batch; tlang track ignored');
  assert.strictEqual(googleCalls[0].searchParams.get('tl'), 'en');
  assert.strictEqual(claudeCalls.length, 0);

  // Hovering a word in the original line shows its translation
  await page.hover('.fsub-src span:nth-of-type(6)');
  await until(page, () => ((document.querySelector('.fsub-tip') || {}).textContent || '').startsWith('lawyer'));
  const tip = await page.evaluate(() => {
    const t = document.querySelector('.fsub-tip');
    return { text: t.innerText, hidden: t.classList.contains('fsub-hidden'), hovered: document.querySelector('.fsub-hover').textContent };
  });
  console.log('hover tip:', tip);
  assert(!tip.hidden);
  assert.strictEqual(tip.hovered, 'Anwalt');
  assert(tip.text.includes('noun: attorney, counsel'), 'alternatives listed, main translation not repeated');
  assert.strictEqual(wordCalls[0].searchParams.get('sl'), 'de');
  await page.hover('.fsub-src span:nth-of-type(1)');
  await page.mouse.move(5, 5);
  await until(page, () => document.querySelector('.fsub-tip').classList.contains('fsub-hidden'));
  await page.hover('.fsub-src span:nth-of-type(6)');
  await until(page, () => document.querySelector('.fsub-tip').textContent.startsWith('lawyer'));
  assert.strictEqual(wordCalls.filter((u) => u.searchParams.get('q') === 'Anwalt').length, 1, 'word lookup cached');
  await page.mouse.move(5, 5);

  // ---- 2. Switch to Claude with a key: re-translates with context
  await setSettings({ engine: 'claude', apiKey: 'sk-ant-api03-test', model: 'claude-haiku-5-5', effort: 'low' });
  await page.evaluate(() => { document.querySelector('video').currentTime = 5.5; });
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'I have a court date later.');
  const said2 = await page.evaluate(() => [...document.querySelectorAll('.fsub-src span.fsub-said')].map((s) => s.textContent));
  assert.deepStrictEqual(said2, ['ich', 'habe', 'noch', 'ein', 'Gericht']);
  const b = claudeCalls[0].body;
  assert.strictEqual(b.model, 'claude-haiku-5-5');
  assert.deepStrictEqual(b.tool_choice, { type: 'auto' });
  assert.deepStrictEqual(b.output_config, { effort: 'low' });
  assert(!('temperature' in b));
  assert(b.system.includes('into English'));
  assert(b.messages[0].content.includes('Video title: Mein Anwalt Sketch'));
  assert.strictEqual(claudeCalls[0].headers['anthropic-dangerous-direct-browser-access'], 'true');
  console.log('claude ok:', await text(page, '.fsub-tr'));

  // A line returned untranslated is asked for again, and the fix is shown
  await page.evaluate(() => { document.querySelector('video').currentTime = 2.0; });
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'Hey, why are you bringing my lawyer?');
  assert.strictEqual(claudeCalls.length, 2, 'one retry for the untranslated lines');
  await page.evaluate(() => { document.querySelector('video').currentTime = 9.8; });
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'Final offer.');
  await page.evaluate(() => { document.querySelector('video').currentTime = 2.0; });
  assert(claudeCalls[1].body.messages[0].content.includes('Ey warum holst'));
  assert(!claudeCalls[1].body.messages[0].content.includes('"text":"ich habe noch'), 'retry sends only the failed line');
  console.log('untranslated line retried ok');

  // Playback advances the highlight on its own
  await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 4.1; v.play(); });
  await page.waitForTimeout(1200);
  const n = await page.evaluate(() => document.querySelectorAll('.fsub-src span.fsub-said').length);
  assert(n >= 3 && n <= 6, `highlight advanced (${n})`);

  // Hovering the subtitles pauses; moving off resumes
  await page.hover('.fsub-box');
  await until(page, () => document.querySelector('video').paused);
  const t1 = await page.evaluate(() => document.querySelector('video').currentTime);
  await page.waitForTimeout(400);
  assert.strictEqual(await page.evaluate(() => document.querySelector('video').currentTime), t1, 'stays paused while hovering');
  await page.mouse.move(5, 5);
  await until(page, () => !document.querySelector('video').paused);
  console.log('hover pause ok');
  // Not resumed if it was already paused before hovering
  await page.evaluate(() => document.querySelector('video').pause());
  await page.hover('.fsub-box');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  assert(await page.evaluate(() => document.querySelector('video').paused), 'manual pause respected');
  // Setting off: hovering doesn't pause
  await setSettings({ pauseOnHover: false });
  await page.evaluate(() => document.querySelector('video').play());
  await page.hover('.fsub-box');
  await page.waitForTimeout(300);
  assert(!(await page.evaluate(() => document.querySelector('video').paused)), 'no pause when setting is off');
  await page.mouse.move(5, 5);
  await setSettings({ pauseOnHover: true });
  await page.evaluate(() => document.querySelector('video').play());
  await page.evaluate(() => document.querySelector('video').pause());

  // ---- 3. Reload: served from cache, no new Claude call
  const before = claudeCalls.length;
  await page.reload();
  await page.waitForSelector('.fsub-overlay', { state: 'attached', timeout: 10000 });
  await until(page, () => document.querySelector('video').readyState >= 1);
  await page.evaluate(() => { document.querySelector('video').currentTime = 5.5; });
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'I have a court date later.');
  assert.strictEqual(claudeCalls.length, before, 'cache hit');
  console.log('cache ok');

  // ---- 3b. Translation off: original line only, nothing sent
  await setSettings({ showTranslation: false });
  await until(page, () => getComputedStyle(document.querySelector('.fsub-tr')).display === 'none');
  assert.strictEqual(await text(page, '.fsub-src'), 'ich habe noch ein Gericht nachher.');
  const callsOff = claudeCalls.length;
  await setSettings({ targetLang: 'fr' }); // would normally re-translate
  await page.waitForTimeout(500);
  assert.strictEqual(claudeCalls.length, callsOff, 'no requests while translation is off');
  await setSettings({ targetLang: 'en', showTranslation: true });
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'I have a court date later.');
  // N key toggles it too (but not Shift+N, YouTube's "next video")
  await page.keyboard.press('n');
  await until(page, () => getComputedStyle(document.querySelector('.fsub-tr')).display === 'none');
  assert.strictEqual(await sw.evaluate(() => chrome.storage.local.get('showTranslation').then((r) => r.showTranslation)), false);
  await page.keyboard.press('Shift+N');
  await page.waitForTimeout(300);
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.fsub-tr')).display), 'none', 'Shift+N ignored');
  await page.keyboard.press('n');
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'I have a court date later.');
  console.log('translation toggle ok');

  // ---- 3c. Highlight colour setting
  await setSettings({ highlightColor: '#ff8800' });
  await until(page, () => {
    const s = document.querySelector('.fsub-src span.fsub-said');
    return s && getComputedStyle(s).color === 'rgb(255, 136, 0)';
  });
  await setSettings({ highlightColor: 'not-a-colour' });
  await until(page, () => getComputedStyle(document.querySelector('.fsub-src span.fsub-said')).color === 'rgb(185, 164, 255)');
  await setSettings({ highlightColor: '#b9a4ff' });
  console.log('highlight colour ok');

  // ---- 4. Bad key: falls back to Google and says so
  await sw.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('cache:')));
  });
  await setSettings({ apiKey: 'sk-ant-api03-BAD' });
  await until(page, () => ((document.querySelector('.fsub-status') || {}).textContent || '').includes('Google'));
  console.log('fallback notice:', await text(page, '.fsub-status'));
  await until(page, () => (document.querySelector('.fsub-tr') || {}).textContent === 'I still have a dish later.');

  // ---- 5. CC off hides the overlay
  await page.evaluate(() => document.querySelector('.ytp-subtitles-button').setAttribute('aria-pressed', 'false'));
  await page.waitForTimeout(200);
  assert(await page.evaluate(() => document.querySelector('.fsub-overlay').classList.contains('fsub-hidden')));

  // ---- 6. Settings popup: estimates in the effort menu
  await setSettings({ apiKey: 'sk-ant-api03-test', engine: 'claude' });
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 360, height: 640 });
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await until(popup, () => document.getElementById('apiKey').value.length > 0);
  const efforts = await popup.$$eval('#effort option', (os) => os.map((o) => o.textContent));
  console.log('effort menu:', efforts);
  assert(efforts.every((t, i) => i === 3 || /\$\d.*· \d(\.\d)?\/5/.test(t)));
  await popup.selectOption('#modelSelect', 'claude-sonnet-5-5');
  const sonnet = await popup.$$eval('#effort option', (os) => os.map((o) => o.textContent));
  console.log('sonnet menu:', sonnet);
  await popup.selectOption('#modelSelect', 'claude-haiku-4-5');
  assert(await popup.$eval('#effort', (e) => e.disabled));
  await popup.selectOption('#modelSelect', 'claude-haiku-5-5');
  await popup.click('#test');
  await until(popup, () => /Key works|rror/.test(document.getElementById('msg').textContent));
  console.log('test key:', await text(popup, '#msg'));

  console.log('ALL E2E CHECKS PASSED');
  await ctx.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
