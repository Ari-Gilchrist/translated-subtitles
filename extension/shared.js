// Shared tables: languages, models, and the price/accuracy estimates shown in settings.
(function (root) {
  const LANGS = [
    ['en', 'English'], ['de', 'German'], ['es', 'Spanish'], ['fr', 'French'], ['it', 'Italian'],
    ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['sv', 'Swedish'], ['da', 'Danish'],
    ['no', 'Norwegian'], ['fi', 'Finnish'], ['el', 'Greek'], ['tr', 'Turkish'], ['ru', 'Russian'],
    ['uk', 'Ukrainian'], ['cs', 'Czech'], ['hu', 'Hungarian'], ['ro', 'Romanian'], ['ar', 'Arabic'],
    ['iw', 'Hebrew'], ['fa', 'Persian'], ['hi', 'Hindi'], ['bn', 'Bengali'], ['ur', 'Urdu'],
    ['id', 'Indonesian'], ['ms', 'Malay'], ['vi', 'Vietnamese'], ['th', 'Thai'], ['tl', 'Filipino'],
    ['zh-CN', 'Chinese (Simplified)'], ['zh-TW', 'Chinese (Traditional)'], ['ja', 'Japanese'], ['ko', 'Korean'],
  ];

  // Rough token volume for 10 hours of speech, including the context lines and
  // instructions sent with each batch. "think" is extra output from thinking per effort level.
  const TEN_HOURS = { input: 0.43e6, output: 0.15e6, think: { low: 0.06e6, medium: 0.17e6, high: 0.42e6, default: 0.17e6 } };

  // price: USD per million tokens [input, output]. tok: tokenizer factor vs older models.
  // acc: rough accuracy guide out of 5 based on model tier. Not a measured score.
  const MODELS = {
    'claude-haiku-5-5': { name: 'Claude Haiku 5.5', price: [0.1, 0.5], tok: 1.3, effort: true, acc: { low: 3.5, medium: 4, high: 4, default: 4 } },
    'claude-sonnet-5-5': { name: 'Claude Sonnet 5.5', price: [2, 10], tok: 1.3, effort: true, acc: { low: 4, medium: 4.5, high: 4.5, default: 4.5 } },
    'claude-haiku-4-5': { name: 'Claude Haiku 4.5', price: [1, 5], tok: 1, effort: false, acc: 3 },
  };
  const GOOGLE_ACC = 2.5;

  function estimate(model, effort) {
    const m = MODELS[model];
    if (!m) return null;
    const e = m.effort ? effort || 'default' : null;
    const input = TEN_HOURS.input * m.tok;
    const output = TEN_HOURS.output * m.tok + (e ? TEN_HOURS.think[e] : 0);
    const cost = (input * m.price[0] + output * m.price[1]) / 1e6;
    const acc = m.effort ? m.acc[e] : m.acc;
    return { cost, acc };
  }

  function fmtCost(c) {
    if (c == null) return 'price unknown';
    return c < 1 ? `≈$${c.toFixed(2)}` : `≈$${c.toFixed(c < 10 ? 2 : 0)}`;
  }

  function langName(code) {
    const hit = LANGS.find(([c]) => c === code);
    return hit ? hit[1] : code;
  }
  // Older settings stored a language name ("English"); map it to a code.
  function langCode(value) {
    if (!value) return 'en';
    if (LANGS.some(([c]) => c === value)) return value;
    const hit = LANGS.find(([, n]) => n.toLowerCase() === String(value).toLowerCase());
    return hit ? hit[0] : 'en';
  }

  root.DualSubsShared = { LANGS, MODELS, GOOGLE_ACC, estimate, fmtCost, langName, langCode };
})(typeof self !== 'undefined' ? self : this);
