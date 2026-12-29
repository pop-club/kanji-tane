// 五と王・右・目・失・矢を 2位から助ける判定（js/recognizer.js の shapeRescue）の確認。node tests/go-ou-rescue.js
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
// 右と 似た字（5画）
const kuchi = [line([95, 135], [92, 215]), poly([95, 135], [190, 135], [182, 215]), line([92, 215], [185, 213])];
const nana = (x, y) => poly([x, y], [105, 130], [25, 210]);
const yoko = line([45, 90], [210, 90]);
const migi = [nana(128, 30), yoko, ...kuchi], migi2 = [yoko, nana(128, 30), ...kuchi];   // 書き順がちがっても 形は同じ
const ishi = [line([45, 45], [215, 45]), nana(120, 47), ...kuchi], ishi2 = [ishi[0], nana(122, 38), ...kuchi];   // 石（ななめが 少し出る石）
const hidari = [yoko, nana(115, 30), line([100, 145], [200, 145]), line([150, 145], [150, 212]), line([80, 212], [220, 212])];
const furui = [yoko, line([128, 30], [128, 130]), ...kuchi];
const nuno = [nana(125, 30), line([40, 75], [215, 75]), line([85, 115], [85, 190]), poly([85, 115], [185, 115], [182, 185]), line([135, 85], [135, 235])];
const open = [migi[0], migi[1], kuchi[0], kuchi[1], line([100, 172], [180, 172])];   // 口の下が あいている
// 目と巨、失と矢と央（5画）
const me = [line([60, 40], [62, 215]), poly([60, 40], [185, 38], [188, 215]), line([62, 98], [186, 97]), line([62, 155], [186, 154]), line([62, 213], [186, 212])];
const kyo = [line([60, 40], [60, 215]), line([60, 42], [200, 40]), poly([62, 95], [180, 94], [180, 155]), line([62, 155], [180, 154]), line([60, 213], [205, 212])];
const shitsu = (y) => [line([70, 45], [48, 100]), line([66, 80], [190, 78]), line([35, 130], [220, 127]), poly([128, y], [124, 135], [40, 220]), line([128, 132], [215, 218])];
const ou5 = [line([70, 75], [72, 130]), poly([70, 76], [185, 74], [182, 130]), line([30, 132], [225, 130]), poly([128, 35], [124, 135], [40, 220]), line([128, 132], [215, 218])];
const ouLow = (d) => [line([60, 90], [62, 132]), poly([60, 90], [190, 88], [188, 88 + d]), line([30, 132], [225, 130]), poly([128, 40], [124, 135], [40, 220]), line([128, 132], [215, 218])];   // 箱の浅い央
const kyoBig = [me[0], line([60, 40], [188, 40]), poly([60, 50], [186, 50], [186, 205]), line([60, 205], [186, 205]), line([60, 215], [188, 215])];
const meUp = [line([60, 40], [60, 215]), poly([60, 105], [100, 70], [150, 45], [175, 40], [175, 175]), line([62, 72], [172, 70]), line([62, 140], [172, 138]), line([62, 212], [172, 210])];
const third = (r) => [{ char: '左', score: 40 }, { char: '在', score: 41 }, { char: '右', score: 40 * r }];
const near = (a, b) => [{ char: a, score: 40 }, { char: b, score: 45 }], far = (a, b) => [{ char: a, score: 20 }, { char: b, score: 45 }];
const run = (cands, ch, paths, n) => R.judge(cands, ch, { std: '右左目巨失矢'.includes(ch) ? 5 : 4, strokes: n || 4, paths }).result;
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
  ['右を書いて 3位（左・在と僅差）→ 正解', run(third(1.05), '右', migi, 5), 'correct'],
  ['右を 横線から書いて 3位 → 正解', run(third(1.05), '右', migi2, 5), 'correct'],
  ['右を書いて 差が大きい → 書き直し', run(third(1.6), '右', migi, 5), 'retry'],
  ['右の上に 関係のない字がいる → 助けない', run([{ char: '左', score: 40 }, { char: '花', score: 41 }, { char: '右', score: 42 }], '右', migi, 5), 'retry'],
  ['右の問題に 石 → 正解にしない', run(near('石', '右'), '右', ishi, 5), 'retry'],
  ['右の問題に ななめが少し出る石 → 正解にしない', run(near('石', '右'), '右', ishi2, 5), 'retry'],
  ['右の問題に 左 → 正解にしない', run(near('左', '右'), '右', hidari, 5), 'retry'],
  ['右の問題に 左（差が大きい）→ まちがい', run(far('左', '右'), '右', hidari, 5), 'wrong'],
  ['右の問題に 古 → 正解にしない', run(near('古', '右'), '右', furui, 5), 'retry'],
  ['右の問題に 布 → 正解にしない', run(near('左', '右'), '右', nuno, 5), 'retry'],
  ['右の問題に 口の下があいた形 → 正解にしない', run(near('左', '右'), '右', open, 5), 'retry'],
  ['目を書いて 巨と僅差 → 正解', run(near('巨', '目'), '目', me, 5), 'correct'],
  ['目の問題に 巨 → まちがい', run(near('巨', '目'), '目', kyo, 5), 'wrong'],
  ['目の問題に 巨（1位が目でも）→ まちがい', run(near('目', '巨'), '目', kyo, 5), 'wrong'],
  ['目の問題に かたむいた巨（1位が目でも）→ まちがい', run(near('目', '巨'), '目', kyo.map((s) => s.map(([x, y]) => [x + (215 - y) * 0.12, y - (x - 60) * 0.12])), 5), 'wrong'],
  ['上の辺が 右上がりで 中の線が高い目 → まちがいに しない', run(near('目', '巨'), '目', meUp, 5), 'correct'],
  ['目を書いて 1位が目 → 正解', run(near('目', '巨'), '目', me, 5), 'correct'],
  ['巨の問題に 巨 → 正解', run(near('巨', '目'), '巨', kyo, 5), 'correct'],
  ['失を書いて 央と僅差 → 正解', run(near('央', '失'), '失', shitsu(35), 5), 'correct'],
  ['矢を書いて 失と僅差 → 正解', run(near('失', '矢'), '矢', shitsu(80), 5), 'correct'],
  ['失の問題に 矢 → 正解にしない', run(near('矢', '失'), '失', shitsu(80), 5), 'retry'],
  ['矢の問題に 失 → 正解にしない', run(near('失', '矢'), '矢', shitsu(35), 5), 'retry'],
  ['失の問題に 央 → 正解にしない', run(near('央', '失'), '失', ou5, 5), 'retry'],
  ['失の問題に 浅い央 → 正解にしない', run(near('央', '失'), '失', ouLow(40), 5), 'retry'],
  ['失の問題に 浅い央（差が大きい）→ まちがい', run(far('央', '失'), '失', ouLow(40), 5), 'wrong'],
  ['失の問題に 右のたてが短い央 → 正解にしない', run(near('央', '失'), '失', ouLow(24), 5), 'retry'],
  ['失を書いても 央と差が大きい → まちがい', run(far('央', '失'), '失', shitsu(35), 5), 'wrong'],
  ['目の問題に わくの大きい巨 → 正解にしない', run(near('巨', '目'), '目', kyoBig, 5), 'retry'],
  ['五を書いて 互と少し差がある → 書き直し', run([{ char: '互', score: 32 }, { char: '五', score: 45 }], '五', go), 'retry'],
  ['五を書いて 互と僅差 → 正解にせず 書き直し', run(near('互', '五'), '五', go), 'retry'],
  ['五の問題で 互と差が大きい → まちがい', run(far('互', '五'), '五', go), 'wrong'],
  ['五の問題に 互（差が大きい）→ まちがい', run(far('互', '五'), '五', tago), 'wrong'],
  ['左の問題に 右 → 助けない', run(near('右', '左'), '左', migi, 5), 'retry'],
]) {
  const ok = got === want;
  if (!ok) failed++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : ' → ' + got));
}
console.log(failed ? failed + ' 件失敗' : '全部合格');
process.exitCode = failed ? 1 : 0;
