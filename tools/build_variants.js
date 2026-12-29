// よくある書き方の手本（KanjiVG の筆画を書きかえたもの）を作る
//  五: 2画目を下の横線の近くまでまっすぐ伸ばし、3画目を2画目より少し左から始める形。
//      この形で書くと 王 に読まれやすかった（実際の書き方の記録で確認）。
//  子: 3画目の横棒が短い形（中山の実地報告「子の判定が厳しい」2026-12-25）。
//  遜遡謎餌餅: 許容字形（下の別ブロック）。
//  LOOK: 小学生モードで 小学校の字と読まれやすい 中学の字（目に巨、計に訃 など）。中学の手本（約4MB）から この字の分だけ写す。
//      漢検モードで 中学の手本を読んだあとは 使わない（同じ手本が2つにならないように。js/app.js の applyRefs）
// 全体の検証: 小学校の字3078サンプルで判定は変わらず、記録した五7つは まちがい0（正解5・書き直し2）
// usage: node tools/build_variants.js <kanjivg/kanji> vendor/kanjivg-refs/kvg-refs-variants.js
'use strict';
const fs = require('fs');
global.window = globalThis; global.document = { addEventListener() {} };
require('../vendor/kanjicanvas/kanji-canvas.js');
const R = require('../js/recognizer.js');
const [kvgDir, out] = process.argv.slice(2);
const K = require('./kvg.js')(kvgDir, 9001);
const box = { width: 109, height: 109 };
const list = [];
{ // 五
  const b = K.loadKVG('五'), s2 = b[1], s3 = b[2], s4 = b[3];
  const x2 = s2[0][0], y2 = s2[0][1], yb = Math.min(...s4.map((p) => p[1])) - 8, x3s = s3[0][0];
  const sx = x2 - (x2 - x3s) * 0.9;
  for (const lean of [0, 0.6]) for (let k = 0; k < 2; k++) {
    const v2 = []; for (let t = 0; t <= 10; t++) v2.push([x2 - lean * t, y2 + (yb - y2) * 0.85 * t / 10]);
    const v3 = s3.map(([x, y]) => [x < x2 ? sx + (x - x3s) * (x2 - sx) / (x2 - x3s || 1) : x, y]);
    const f = R.features(K.distort([b[0], v2, v3, s4], 1), box).map((s) => s.map((p) => [Math.round(p[0]), Math.round(p[1])]));
    list.push(['五', 4, f]);
  }
}
{ // 子: 3画目の横棒を短く書くと 干 に読まれやすかった（横棒を手本の68%にした形）
  const b = K.loadKVG('子'), xs = b[2].map((p) => p[0]), cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const f = R.features([b[0], b[1], b[2].map(([x, y]) => [cx + (x - cx) * 0.68, y])], box);
  list.push(['子', 3, f.map((s) => s.map((p) => [Math.round(p[0]), Math.round(p[1])]))]);
}
// 遜・遡・謎・餌・餅: 常用漢字表の許容字形（KanjiVG の Hyougai の形。標準より1画少ない）
for (const ch of '遜遡謎餌餅') {
  const p = R.makePattern(ch, K.loadKVG(ch, 'Hyougai'), box);
  list.push([ch, p[1], p[2].map((s) => s.map((q) => [Math.round(q[0]), Math.round(q[1])]))]);
}
const LOOK = '丈且乏了互享充克冒卑卓厄召吉含呂呈堤墨壱宜寛寡崖巨忌忍怠恵患慕慮拒掌揚敢旦暦更析泊涼湿漠漬狩瓦甲眉窒篤糾索累肌肯臭般芋芝芳茎蓄薦薫蛮訃貞貢貪貫酪隻雷駄駆騎騒鶏';
require('../vendor/kanjivg-refs/kvg-refs-mid.js');
const look = window.POPKANJI_KVG_REFS_MID.filter((p) => LOOK.includes(p[0]));
fs.writeFileSync(out, '/*\n * よくある書き方の手本（tools/build_variants.js で作成）\n * KanjiVG (c) Ulrich Apel の筆画データを書きかえて作成。CC BY-SA 3.0\n */\n' +
  'window.POPKANJI_KVG_REFS = (window.POPKANJI_KVG_REFS || []).concat(' + JSON.stringify(list) + ');\n' +
  '// 小学校の字と 似ている 中学の字の手本（小学生モード用。kvg-refs-mid.js から写したもの）\nwindow.POPKANJI_KVG_REFS_LOOK = ' + JSON.stringify(look) + ';\n');
console.log(list.length, '件・似た字', look.length, '件');
