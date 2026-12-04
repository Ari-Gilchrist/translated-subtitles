// Regenerates the README images in docs/ using a mock player page and a mocked
// Claude API (no real YouTube content or API key needed).
// Needs: ffmpeg on PATH, `npx playwright install chromium`.  Run: npm run screenshots
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXT = path.resolve(__dirname, '../extension');
const DOCS = path.resolve(__dirname, '../docs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dualsubs-shots-'));

const DIALOGUE = [
  ['Hast du den Schlüssel schon wieder verloren?', 'Did you lose the key again?'],
  ['Nein, er liegt bestimmt im Auto.', "No, it's definitely in the car."],
  ['Das Auto steht aber in der Werkstatt.', 'But the car is at the garage.'],
  ['Dann gehen wir eben zu Fuß.', "Then we'll just walk."],
];

// Build auto-caption style json3 with per-word timing.
function captions() {
  const events = [{ tStartMs: 0, dDurationMs: 60000, id: 1 }];
  let t = 600;
  for (const [line] of DIALOGUE) {
    const words = line.split(' ');
    events.push({
      tStartMs: t, dDurationMs: words.length * 330 + 800, wWinId: 1,
      segs: words.map((w, k) => (k ? { utf8: ` ${w}`, tOffsetMs: k * 330 } : { utf8: w })),
    });
    t += words.length * 330 + 900;
  }
  return { events };
}

const PAGE = `<!doctype html><html><head><title>Demo - YouTube</title></head>
<body style="margin:0;background:#0f0f0f">
<div id="movie_player" style="position:relative;width:960px;height:540px;background:#000;overflow:hidden">
  <video muted playsinline style="width:100%;height:100%;display:block"></video>
  <button class="ytp-subtitles-button" aria-pressed="false" style="position:absolute;right:0;top:0;opacity:0"></button>
</div>
<script>
  fetch('/demo.webm').then(r => r.blob()).then(b => { document.querySelector('video').src = URL.createObjectURL(b); });
  document.querySelector('.ytp-subtitles-button').addEventListener('click', function () {
    this.setAttribute('aria-pressed', 'true');
    fetch('/api/timedtext?v=DEMO0000001&lang=de&kind=asr&fmt=json3');
  });
</script></body></html>`;

(async () => {
  const video = path.join(TMP, 'demo.webm');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
    'gradients=s=960x540:c0=0x0b1d33:c1=0x3b2a6b:c2=0x0d5c63:c3=0x1b1b1b:n=4:speed=0.015:duration=20:rate=24',
    '-vf', 'format=yuv420p', '-c:v', 'libvpx', '-b:v', '400k', video]);

  const ctx = await chromium.launchPersistentContext(path.join(TMP, 'profile'), {
    channel: 'chromium', headless: true, colorScheme: 'dark',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const tr = Object.fromEntries(DIALOGUE);
  await ctx.route('https://api.anthropic.com/**', (route) => {
    const body = JSON.parse(route.request().postData());
    if (!body.tools) return route.fulfill({ json: { content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 10, output_tokens: 1 } } });
    const lines = JSON.parse(body.messages[0].content.match(/Lines to translate \(JSON\):\n(\[.*\])/)[1]);
    route.fulfill({ json: {
      content: [{ type: 'tool_use', id: 't', name: 'submit_translations', input: { translations: lines.map((l) => ({ i: l.i, t: tr[l.text] || l.text })) } }],
      usage: { input_tokens: 43120, output_tokens: 17890 },
    } });
  });
  // Hover word lookups go to Google's dictionary endpoint.
  const WORDS = { 'Schlüssel': ['key', 'noun', ['wrench', 'spanner', 'clef']] };
  await ctx.route('https://translate.googleapis.com/**', (route) => {
    const w = new URL(route.request().url()).searchParams.get('q');
    const [main, pos, alts] = WORDS[w] || [w, '', []];
    route.fulfill({ json: [[[main, w]], alts.length ? [[pos, [main, ...alts]]] : null, 'de'] });
  });
  await ctx.route('https://www.youtube.com/**', (route) => {
    const url = route.request().url();
    if (url.includes('/api/timedtext')) return route.fulfill({ json: captions() });
    if (url.endsWith('/demo.webm')) return route.fulfill({ contentType: 'video/webm', body: fs.readFileSync(video) });
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });

  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  await sw.evaluate(() => chrome.storage.local.set({ engine: 'claude', apiKey: 'sk-ant-api03-demo', model: 'claude-haiku-5-5', effort: 'low', srcScale: 1.15, trScale: 1 }));

  const page = await ctx.newPage();
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('https://www.youtube.com/watch?v=DEMO0000001');
  await page.waitForSelector('.fsub-overlay', { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);

  // Still image, mid-sentence, so the highlight is visible.
  await page.evaluate(() => { document.querySelector('video').currentTime = 4.75; });
  await page.waitForFunction(() => document.querySelector('.fsub-tr').textContent.includes('car'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(DOCS, 'overlay.png') });

  // Hovering a word shows its translation.
  await page.evaluate(() => { document.querySelector('video').currentTime = 1.9; });
  await page.waitForFunction(() => document.querySelector('.fsub-tr').textContent.includes('key'));
  const word = page.locator('.fsub-src span', { hasText: 'Schlüssel' });
  await word.hover();
  await page.waitForFunction(() => document.querySelector('.fsub-tip').textContent.startsWith('key'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(DOCS, 'hover.png'), clip: { x: 120, y: 290, width: 720, height: 210 } });
  await page.mouse.move(5, 5);

  // Animated GIF: step through time so word timing is exact in every frame.
  const frames = path.join(TMP, 'frames');
  fs.mkdirSync(frames);
  let n = 0;
  for (let t = 0.4; t <= 12.4; t += 0.15) {
    await page.evaluate((s) => { document.querySelector('video').currentTime = s; }, t);
    await page.waitForTimeout(60);
    await page.screenshot({ path: path.join(frames, `f${String(n++).padStart(4, '0')}.png`) });
  }
  const pal = path.join(TMP, 'pal.png');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '6.667', '-i', path.join(frames, 'f%04d.png'),
    '-vf', 'crop=960:200:0:340,scale=720:-1:flags=lanczos,palettegen=max_colors=64', pal]);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '6.667', '-i', path.join(frames, 'f%04d.png'), '-i', pal,
    '-lavfi', 'crop=960:200:0:340,scale=720:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=none', '-loop', '0', path.join(DOCS, 'demo.gif')]);

  // Settings popup
  const extId = sw.url().split('/')[2];
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 360, height: 700 });
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.waitForFunction(() => document.getElementById('apiKey').value.length > 0);
  await popup.waitForTimeout(200);
  const h = await popup.evaluate(() => document.body.scrollHeight);
  await popup.setViewportSize({ width: 360, height: h });
  await popup.screenshot({ path: path.join(DOCS, 'settings.png') });

  await ctx.close();
  console.log('Wrote docs/overlay.png, docs/hover.png, docs/demo.gif, docs/settings.png');
})().catch((e) => { console.error(e); process.exit(1); });
