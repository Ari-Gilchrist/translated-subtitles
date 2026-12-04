const assert = require('assert');
const C = require('../extension/captions.js');

// Auto-generated (ASR) json3: rolling windows, per-word offsets, newline append events.
const asr = {
  wireMagic: 'pb3',
  events: [
    { tStartMs: 0, dDurationMs: 60000, id: 1, wpWinPosId: 1, wsWinStyleId: 1 },
    { tStartMs: 1000, dDurationMs: 4000, wWinId: 1, segs: [
      { utf8: 'so', acAsrConf: 0 }, { utf8: ' du', tOffsetMs: 300 }, { utf8: ' kommst', tOffsetMs: 600 },
      { utf8: ' mit', tOffsetMs: 1000 }, { utf8: ' wieso', tOffsetMs: 1400 } ] },
    { tStartMs: 2900, dDurationMs: 2100, wWinId: 1, aAppend: 1, segs: [{ utf8: '\n' }] },
    // 2.5 s pause before next words -> new sentence
    { tStartMs: 5000, dDurationMs: 4000, wWinId: 1, segs: [
      { utf8: 'ich' }, { utf8: ' habe', tOffsetMs: 200 }, { utf8: ' noch', tOffsetMs: 400 }, { utf8: ' ein', tOffsetMs: 600 },
      { utf8: ' Gericht', tOffsetMs: 800 }, { utf8: ' nachher.', tOffsetMs: 1200 } ] },
    { tStartMs: 6600, dDurationMs: 2000, wWinId: 1, segs: [
      { utf8: 'Hallo' }, { utf8: ' das', tOffsetMs: 300 }, { utf8: ' ist', tOffsetMs: 500 },
      { utf8: ' mein', tOffsetMs: 700 }, { utf8: ' Anwalt', tOffsetMs: 900 } ] },
  ],
};
let r = C.parseCaptions(JSON.stringify(asr));
assert.strictEqual(r.wordTimed, true);
assert.deepStrictEqual(r.sentences.map((s) => s.text), [
  'so du kommst mit wieso', 'ich habe noch ein Gericht nachher.', 'Hallo das ist mein Anwalt',
]);
assert.strictEqual(r.sentences[0].words[2].start, 1600);
assert.strictEqual(r.sentences[1].words[4].text, 'Gericht');
assert.strictEqual(r.sentences[1].words[4].start, 5800);
// sentenceAt
assert.strictEqual(C.sentenceAt(r.sentences, 500), -1);
assert.strictEqual(C.sentenceAt(r.sentences, 1700), 0);
assert.strictEqual(C.sentenceAt(r.sentences, 5900), 1);
assert.strictEqual(C.sentenceAt(r.sentences, 7000), 2);
assert.strictEqual(C.sentenceAt(r.sentences, 30000), -1);

// Manual (line-timed) json3
const manual = { events: [
  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'So, du kommst mit. Wieso?' }] },
  { tStartMs: 2500, dDurationMs: 2000, segs: [{ utf8: 'Ey, ich feier dich voll, ne?' }] },
] };
r = C.parseCaptions(JSON.stringify(manual));
assert.strictEqual(r.wordTimed, false);
assert.deepStrictEqual(r.sentences.map((s) => s.text), ['So, du kommst mit.', 'Wieso?', 'Ey, ich feier dich voll, ne?']);
const ws = r.sentences[0].words;
for (let i = 1; i < ws.length; i++) assert(ws[i].start > ws[i - 1].start, 'interpolated times increase');

// srv3 XML with word timing and entities
const srv3 = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>
<p t="1000" d="3000" w="1"><s ac="0">Ich</s><s t="400" ac="0"> bin&#39;s</s><s t="800"> sein</s><s t="1200"> Anwalt.</s></p>
<p t="2500" d="1500" w="1" a="1">
</p></body></timedtext>`;
r = C.parseCaptions(srv3);
assert.strictEqual(r.wordTimed, true);
assert.deepStrictEqual(r.sentences.map((s) => s.text), ["Ich bin's sein Anwalt."]);

// Legacy format
const legacy = `<transcript><text start="1.5" dur="2.0">Genau, ich bin &amp;amp; sein Anwalt.</text></transcript>`;
r = C.parseCaptions(legacy);
assert.strictEqual(r.sentences[0].text, 'Genau, ich bin & sein Anwalt.');
assert.strictEqual(r.sentences[0].start, 1500);

// Long unpunctuated ASR run gets split
const longEv = { tStartMs: 0, dDurationMs: 20000, wWinId: 1, segs: [] };
for (let i = 0; i < 60; i++) longEv.segs.push(i ? { utf8: ' wort' + i, tOffsetMs: i * 250 } : { utf8: 'wort0' });
r = C.parseCaptions(JSON.stringify({ events: [longEv] }));
assert(r.sentences.length >= 3, 'split long run');
assert(r.sentences.every((s) => s.words.length <= 28));

console.log('captions tests passed:', 'ok');
