// 五と王を 2位から助ける判定（js/recognizer.js の shapeRescue）の確認。node tests/go-ou-rescue.js
'use strict';
global.window = globalThis; global.document = { addEventListener() {} };
require('../vendor/kanjicanvas/kanji-canvas.js');
const R = require('../js/recognizer.js');
const line = (a, b) => [0, 1, 2, 3, 4].map((i) => [a[0] + (b[0] - a[0]) * i / 4, a[1] + (b[1] - a[1]) * i / 4]);
const poly = (...p) => p.slice(1).flatMap((q, i) => line(p[i], q));
const ou = [line([50, 40], [200, 40]), line([60, 120], [190, 120]), line([128, 40], [128, 215]), line([30, 215], [230, 215])];
const go = [line([50, 40], [200, 40]), line([120, 40], [90, 215]), poly([60, 120], [180, 120], [175, 215]), line([30, 215], [230, 215])];
const hane = [ou[0], ou[1], poly([128, 40], [128, 215], [85, 190]), ou[3]];   // はねの大きい王
const tago = [line([40, 40], [210, 40]), poly([110, 45], [70, 140], [160, 140]), poly([90, 95], [170, 95], [140, 215]), line([25, 215], [235, 215])];   // 互
const ushi = [poly([60, 40], [200, 40], [190, 215]), line([110, 45], [100, 215]), line([50, 120], [220, 120]), line([25, 215], [235, 215])];   // 丑
const goShort = [go[0], go[1], poly([60, 120], [170, 118], [160, 160]), go[3]];   // 3画目の たてが短い五
const near = (a, b) => [{ char: a, score: 40 }, { char: b, score: 45 }], far = (a, b) => [{ char: a, score: 20 }, { char: b, score: 45 }];
const run = (cands, ch, paths, n) => R.judge(cands, ch, { std: 4, strokes: n || 4, paths }).result;
let failed = 0;
for (const [name, got, want] of [
  ['五を書いて 王と僅差 → 正解', run(near('王', '五'), '五', go), 'correct'],
  ['五を書いて 王と差が大きい → 書き直し', run(far('王', '五'), '五', go), 'retry'],
  ['王を書いて 五と僅差 → 正解', run(near('五', '王'), '王', ou), 'correct'],
  ['はねの大きい王を書いて 五と僅差 → 正解', run(near('五', '王'), '王', hane), 'correct'],
  ['五の問題に 王（僅差）→ 書き直し', run(near('王', '五'), '五', ou), 'retry'],
  ['五の問題に 王（差が大きい）→ まちがい', run(far('王', '五'), '五', ou), 'wrong'],
  ['五の問題に はねの大きい王（僅差）→ 書き直し', run(near('王', '五'), '五', hane), 'retry'],
  ['五の問題に はねの大きい王（差が大きい）→ まちがい', run(far('王', '五'), '五', hane), 'wrong'],
  ['王の問題に 五（差が大きい）→ まちがい', run(far('五', '王'), '王', go), 'wrong'],
  ['五の問題に 互（僅差）→ 書き直し', run(near('王', '五'), '五', tago), 'retry'],
  ['五の問題に 丑（僅差）→ 書き直し', run(near('王', '五'), '五', ushi), 'retry'],
  ['王の問題に 3画目の短い五（僅差）→ 書き直し', run(near('五', '王'), '王', goShort), 'retry'],
  ['1位なら 形を見ないで 正解のまま', run(near('五', '王'), '五', ou), 'correct'],
  ['画数がちがえば 助けない', run(near('王', '五'), '五', go, 5), 'retry'],
  ['筆跡がなければ 助けない', run(near('王', '五'), '五', undefined), 'retry'],
  ['ほかの字に読まれたら 助けない', run(near('正', '五'), '五', go), 'retry'],
  ['表にない字は 助けない', run(near('土', '士'), '士', ou.slice(1)), 'retry'],
]) {
  const ok = got === want;
  if (!ok) failed++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : ' → ' + got));
}
console.log(failed ? failed + ' 件失敗' : '全部合格');
process.exitCode = failed ? 1 : 0;
