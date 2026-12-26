// 似た字の形チェック（js/recognizer.js の shapeOk）の確認。node tests/pairs-shape.js
'use strict';
global.window = globalThis; global.document = { addEventListener() {} };
require('../vendor/kanjicanvas/kanji-canvas.js');
const R = require('../js/recognizer.js');
const line = (a, b) => [0, 1, 2, 3, 4].map((i) => [a[0] + (b[0] - a[0]) * i / 4, a[1] + (b[1] - a[1]) * i / 4]);
const poly = (...p) => p.slice(1).flatMap((q, i) => line(p[i], q));
const tsuchi = [line([60, 100], [200, 100]), line([128, 40], [128, 210]), line([30, 210], [230, 210])];
const shi = [line([30, 100], [230, 100]), line([128, 40], [128, 210]), line([60, 210], [200, 210])];
const ou = [line([50, 40], [200, 40]), line([60, 120], [190, 120]), line([128, 40], [128, 215]), line([30, 215], [230, 215])];
const go = [line([50, 40], [200, 40]), line([120, 40], [90, 215]), poly([60, 120], [180, 120], [175, 215]), line([30, 215], [230, 215])];
const onore = [poly([60, 50], [190, 50], [190, 120]), line([60, 120], [190, 120]), poly([60, 120], [60, 210], [220, 210], [220, 170])];
const mi = [onore[0], onore[1], poly([60, 50], [60, 210], [220, 210], [220, 170])];
let failed = 0;
for (const [name, ch, paths, want] of [
  ['土に土', '土', tsuchi, true], ['土に士', '土', shi, false], ['士に士', '士', shi, true], ['士に土', '士', tsuchi, false],
  ['王に王', '王', ou, true], ['王に五', '王', go, false], ['五に五', '五', go, true], ['五に王', '五', ou, false],
  ['己に己', '己', onore, true], ['己に巳', '己', mi, false], ['表にない字', '一', ou, true], ['線がない', '土', [], true],
]) {
  const ok = R.shapeOk(ch, paths) === want;
  if (!ok) failed++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name);
}
const c = [{ char: '土', score: 10 }, { char: '士', score: 12 }];
const j = R.judge(c, '土', { std: 3, strokes: 3, paths: shi });
if (j.result !== 'retry' || j.reason !== 'shape') { failed++; console.log('  FAIL judge は書き直しにする'); }
console.log(failed ? failed + ' 件失敗' : '全部合格');
process.exitCode = failed ? 1 : 0;
