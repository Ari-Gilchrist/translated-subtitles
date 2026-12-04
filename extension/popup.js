const { LANGS, MODELS, GOOGLE_ACC, estimate, fmtCost, langCode } = self.DualSubsShared;

const DEFAULTS = {
  engine: 'google', apiKey: '', model: 'claude-haiku-5-5', targetLang: 'en', effort: 'low',
  enabled: true, showTranslation: true, highlightColor: '#b9a4ff', autoCaptions: true, pauseOnHover: true, fontScale: 1, srcScale: null, trScale: null,
};
const EFFORTS = [
  ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['default', 'Model default'],
];

const $ = (id) => document.getElementById(id);
const SCALES = ['srcScale', 'trScale'];
const showColor = () => { $('highlightPreview').style.color = $('highlightColor').value; };
const showScale = (key) => { $(`${key}Val`).textContent = `${Math.round($(key).value * 100)}%`; };
const stars = (n) => `${n}/5`;

function msg(text, kind = '') {
  $('msg').textContent = text;
  $('msg').className = kind;
}

function option(value, text) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  return o;
}

// Static lists
for (const [code, name] of LANGS) $('targetLang').appendChild(option(code, name));
for (const [id, m] of Object.entries(MODELS)) $('modelSelect').appendChild(option(id, m.name));
$('modelSelect').appendChild(option('custom', 'Other model ID…'));


function currentModel() {
  return $('modelSelect').value === 'custom' ? $('modelCustom').value.trim() : $('modelSelect').value;
}

// Rebuild the effort menu so each option shows its estimated cost and accuracy.
function refreshEstimates() {
  const model = currentModel();
  const m = MODELS[model];
  const selected = $('effort').value || 'low';
  $('effort').textContent = '';
  for (const [value, label] of EFFORTS) {
    const est = estimate(model, value);
    let text = label;
    if (m && m.effort && est) text = `${label} — ${fmtCost(est.cost)} · ${stars(est.acc)}`;
    else if (m && !m.effort) text = `${label} — not used by this model`;
    $('effort').appendChild(option(value, text));
  }
  $('effort').value = selected;
  $('effort').disabled = !!(m && !m.effort);

  const est = estimate(model, $('effort').value);
  $('claudeSummary').textContent = est
    ? `Estimate for 10 hours of video: ${fmtCost(est.cost)} USD · accuracy ≈ ${stars(est.acc)}.`
    : 'No price data for this model ID; check the Claude pricing page.';
  $('claudeSummary').title = 'Cost assumes ~150 spoken words per minute. Accuracy is a rough guide based on model tier, not a measured score.';
  $('modelCustom').style.display = $('modelSelect').value === 'custom' ? 'block' : 'none';
  const claude = $('engine').value === 'claude';
  $('claudeBox').style.opacity = claude ? '1' : '0.55';
  // The engine only matters for the translation line; word lookups on hover always use Google.
  $('translationOpts').style.opacity = $('showTranslation').checked ? '1' : '0.45';
  $('googleSummary').textContent = claude
    ? 'Understands context and slang. If Claude fails (bad key, no credit), Google is used instead.'
    : `Free · accuracy ≈ ${stars(GOOGLE_ACC)}. Literal; often misses slang and context. Optional: add a Claude key below.`;
  $('test').disabled = !$('apiKey').value.trim();
}

function load() {
  chrome.storage.local.get([...Object.keys(DEFAULTS), 'usage'], (s) => {
    s = { ...DEFAULTS, ...s };
    $('enabled').checked = s.enabled;
    $('targetLang').value = langCode(s.targetLang);
    $('engine').value = s.engine;
    $('apiKey').value = s.apiKey;
    if (MODELS[s.model]) $('modelSelect').value = s.model;
    else { $('modelSelect').value = 'custom'; $('modelCustom').value = s.model; }
    $('effort').value = s.effort;
    // Older versions had one fontScale for both lines; use it until each is set.
    for (const key of SCALES) {
      $(key).value = s[key] || s.fontScale || 1;
      showScale(key);
    }
    $('autoCaptions').checked = s.autoCaptions;
    $('pauseOnHover').checked = s.pauseOnHover;
    $('showTranslation').checked = s.showTranslation;
    $('highlightColor').value = s.highlightColor;
    showColor();
    refreshEstimates();
    renderUsage(s.usage || {});
  });
}

function renderUsage(usage) {
  const table = $('usageTable');
  table.textContent = '';
  const rows = Object.entries(usage);
  if (!rows.length) {
    const tr = table.insertRow();
    tr.insertCell().textContent = 'None yet';
    return;
  }
  for (const [model, u] of rows) {
    const m = MODELS[model];
    const tr = table.insertRow();
    tr.insertCell().textContent = model;
    const a = tr.insertCell(); a.className = 'n';
    a.textContent = `${(u.input / 1000).toFixed(1)}k in / ${(u.output / 1000).toFixed(1)}k out`;
    const c = tr.insertCell(); c.className = 'n';
    c.textContent = m ? fmtCost((u.input * m.price[0] + u.output * m.price[1]) / 1e6) : '';
  }
}

function collect() {
  return {
    enabled: $('enabled').checked,
    targetLang: $('targetLang').value,
    engine: $('engine').value,
    apiKey: $('apiKey').value.trim(),
    model: currentModel() || DEFAULTS.model,
    effort: $('effort').value || 'low',
    srcScale: parseFloat($('srcScale').value) || 1,
    trScale: parseFloat($('trScale').value) || 1,
    autoCaptions: $('autoCaptions').checked,
    pauseOnHover: $('pauseOnHover').checked,
    showTranslation: $('showTranslation').checked,
    highlightColor: $('highlightColor').value,
  };
}

function save(note = 'Saved') {
  const s = collect();
  if (s.engine === 'claude' && !s.apiKey) note = 'Saved. Add an API key to use Claude; using Google until then.';
  return new Promise((r) => chrome.storage.local.set(s, () => { msg(note, 'ok'); r(); }));
}

['modelSelect', 'engine', 'effort'].forEach((id) => $(id).addEventListener('change', refreshEstimates));
$('modelCustom').addEventListener('input', refreshEstimates);
$('apiKey').addEventListener('input', refreshEstimates);
$('save').addEventListener('click', () => save());
$('enabled').addEventListener('change', () => save($('enabled').checked ? 'Turned on' : 'Turned off'));
$('autoCaptions').addEventListener('change', () => save());
$('pauseOnHover').addEventListener('change', () => save());
$('highlightColor').addEventListener('input', () => {
  showColor();
  chrome.storage.local.set({ highlightColor: $('highlightColor').value }); // live preview on the video
});
$('resetColor').addEventListener('click', (e) => {
  e.preventDefault();
  $('highlightColor').value = DEFAULTS.highlightColor;
  showColor();
  chrome.storage.local.set({ highlightColor: DEFAULTS.highlightColor });
});
$('showTranslation').addEventListener('change', () => {
  refreshEstimates();
  save($('showTranslation').checked ? 'Translation on' : 'Translation off: original language only');
});
for (const key of SCALES) {
  $(key).addEventListener('input', () => {
    showScale(key);
    chrome.storage.local.set({ [key]: parseFloat($(key).value) });
  });
}

$('test').addEventListener('click', async () => {
  await save('Testing…');
  chrome.runtime.sendMessage({ type: 'testKey' }, (res) => {
    if (chrome.runtime.lastError) return msg(chrome.runtime.lastError.message, 'err');
    if (res && res.ok) msg(res.result, 'ok'); else msg((res && res.error) || 'Failed', 'err');
    load();
  });
});

$('clear').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'clearCache' }, (res) => {
    msg(res && res.ok ? `Cleared ${res.result} cached video(s)` : 'Could not clear cache', res && res.ok ? 'ok' : 'err');
  });
});

$('resetUsage').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.storage.local.remove('usage', load);
});

load();
