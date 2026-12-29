/*
 * Pop-Kanji recognizer
 * KanjiCanvas (MIT, https://github.com/asdfjkl/kanjicanvas) の認識コアを
 * Pointer Events で取った筆跡から直接呼び出すラッパー。
 * 外部通信は一切しない（参照パターンは同梱の ref-patterns.js）。
 *
 * strokes: [[ [x,y], [x,y], ... ], ...]  任意の座標系
 * box:     { width, height }  入力領域の大きさ（正方形を想定）
 * 戻り値:  [{ char, score }, ...]  score は距離（小さいほど近い）
 */
(function (root) {
  'use strict';

  var KC = root.KanjiCanvas;
  var TMP_ID = '__popkanji_tmp__';
  var FEATURE_INTERVAL = 20;
  var RESAMPLE_STEP = 1.5; // 256座標系での点間隔（参照パターンの記録密度に合わせる）
  var userWeight = 1;
  var userStrict = true;
  var strokePenalty = 0.1; // 画数差1画あたりの上乗せ。tools/penalty_test.js の比較で決めた値

  function scaleTo256(strokes, box) {
    var s = 256 / Math.max(box.width, box.height);
    return strokes.map(function (st) {
      return st.map(function (p) { return [p[0] * s, p[1] * s]; });
    });
  }

  // 端末ごとのサンプリング間隔の違いを吸収するため、筆跡を等間隔に再サンプリング
  function resample(stroke, step) {
    if (stroke.length < 2) {
      var p = stroke[0];
      return [p, [p[0] + 0.5, p[1] + 0.5]]; // 点（ドット）も短い線として扱う
    }
    var out = [stroke[0].slice()];
    var carry = 0;
    for (var i = 1; i < stroke.length; i++) {
      var a = stroke[i - 1], b = stroke[i];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len === 0) continue;
      var t = step - carry;
      while (t <= len) {
        out.push([a[0] + dx * t / len, a[1] + dy * t / len]);
        t += step;
      }
      carry = len - (t - step);
    }
    var last = stroke[stroke.length - 1];
    var ol = out[out.length - 1];
    if (ol[0] !== last[0] || ol[1] !== last[1]) out.push(last.slice());
    if (out.length < 2) out.push([last[0] + 0.5, last[1] + 0.5]);
    return out;
  }

  // KanjiCanvas.fineClassification と同じ計算で、文字列ではなく距離付きの順位を返す
  function fineRanked(input, coarse, limit) {
    var n0 = input.length;
    var res = [];
    for (var i = 0; i < Math.min(coarse.length, 100); i++) {
      var j = coarse[i][0];
      var ref = KC.refPatterns[j];
      var refLen = ref[1];
      if (!(n0 < refLen + 2 && n0 > refLen - 3)) continue;
      // 登録した手本は正しい画数で書かれているので、同じ画数の入力とだけ比べる
      // （王4画の手本が玉5画を、大3画の手本が犬4画を引き寄せるのを防ぐ。tools/crossround.js の結果）
      if ((ref[3] === 'user' || ref[3] === 'kvg') && userStrict && refLen !== n0) continue;
      var map = KC.getMap(ref[2], input, KC.initialDistance);
      map = KC.completeMap(ref[2], input, KC.wholeWholeDistance, map);
      var d = KC.computeWholeDistanceWeighted(ref[2], input, map);
      d = d / Math.min(n0, ref[2].length);
      // 画数の差への上乗せ。1画少ない似た字（間→問など）に1位を取られるのを防ぐ
      d = d * (1 + strokePenalty * Math.abs(n0 - ref[2].length));
      if (ref[3] === 'user') d = d * userWeight; // 登録した手本は少し遠めに見る（ほかの字を引き寄せすぎないため）
      res.push({ char: ref[0], score: d });
    }
    res.sort(function (a, b) { return a.score - b.score; });
    // 同じ字の手本が複数あるときは、いちばん近いものだけを残す
    var seen = {}, out = [];
    for (var k = 0; k < res.length && out.length < (limit || 10); k++) {
      if (seen[res[k].char]) continue;
      seen[res[k].char] = true; out.push(res[k]);
    }
    return out;
  }

  // 筆跡を参照パターンと同じ形式の特徴量に変換する
  function features(strokes, box) {
    var pat = scaleTo256(strokes, box).map(function (s) { return resample(s, RESAMPLE_STEP); });
    KC['recordedPattern_' + TMP_ID] = pat;
    var mn = KC.momentNormalize(TMP_ID);
    delete KC['recordedPattern_' + TMP_ID];
    return KC.extractFeatures(mn, FEATURE_INTERVAL);
  }

  function recognize(strokes, box, limit) {
    if (!strokes || !strokes.length) return [];
    var feats = features(strokes, box);
    var coarse = KC.coarseClassification(feats);
    // 粗い分類の上位100件に同じ字の手本が複数入るため、字の種類で数えて広めに渡す
    var seen = {}, picked = [];
    for (var i = 0; i < coarse.length && picked.length < 100; i++) {
      var ch = KC.refPatterns[coarse[i][0]][0];
      if (!seen[ch]) { seen[ch] = 0; }
      if (seen[ch]++ < 3) picked.push(coarse[i]);
    }
    return fineRanked(feats, picked, limit);
  }

  // 追加の手本（手書きで登録したもの）。[字, 画数, 特徴量] の配列
  function makePattern(ch, strokes, box) {
    var f = features(strokes, box);
    return [ch, f.length, f, 'user'];
  }

  /*
   * 出題漢字との照合。認識失敗と書き間違いを区別する。
   *  - "correct": 1位が出題漢字（opts.std と opts.strokes を渡したときは、画数も strokeOk であること）
   *               1位でも画数がちがえば "retry"（reason: 'strokes'）
   *               五・王・右・目・失・矢だけは、1位でなくても僅差で形が合えば "correct"（rescued: true。下の shapeRescue）
   *  - "retry":   出題漢字が上位にあり、1位との距離比が ratio 以下（正解候補）。
   *               書き直しを促す。不正解として記録しない。
   *  - "wrong":   はっきり別の字と認識された（seenAs に1位の字）
   * 「上位5位以内なら正解」は使わない：士を書くと土が100%上位5位に入るため、
   * 似た字の書き間違いを正解にしてしまう（tools/pairs.js の検証結果）。
   * ratio=1.25 は tools/threshold.js の検証で決めた値。
   */
  // 常用漢字表で 許容字体が認められている5字（しんにょうの点が1つ・しょくへんが「食」の形）。
  // この5字だけ、標準より1画少ない数も正しい画数にする。他の字へは広げない（中山の決定 2026-12-24）
  var KYOYO = '遜遡謎餌餅';
  function strokeOk(ch, std, n) { return n === std || (n === std - 1 && KYOYO.indexOf(ch) >= 0); }

  /*
   * 五と王・右・目・失・矢：正しく書いた五が 王に（王が 五に）、右が 左や在に、目が 巨に、失と矢が たがいに 読まれやすいので、1位でなくても 形が はっきり 出題の字なら 助ける。
   * 助けるだけで、いま正解になる字を 止めることはしない。書き順には よらない。
   * しきい値は 合成の筆跡で決め、実際の五の記録で確かめた値。
   */
  function box(st) {
    var xs = st.map(function (p) { return p[0]; }), ys = st.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    return { x0: x0, x1: x1, y0: y0, y1: y1, w: x1 - x0, h: y1 - y0 };
  }
  // たて線の 終わりの はねを とる。まっすぐな たて線のあとの 短い線（全体の3割まで）だけを はねと みなす。
  // 五の3画目（横に進んでから 下へ折れる）は、折れる前が 横なので とらない
  function trimHook(st) {
    var p = st[0], q = st[st.length - 1], far = 0, at = -1, total = 0, tail = 0, i;
    for (i = 1; i < st.length; i++) {
      total += Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1]);
      var d = Math.abs((q[0] - p[0]) * (p[1] - st[i][1]) - (p[0] - st[i][0]) * (q[1] - p[1]));
      if (d > far) { far = d; at = i; }
    }
    if (at < 1) return st;
    for (i = at + 1; i < st.length; i++) tail += Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1]);
    var body = st.slice(0, at + 1), b = box(body);
    return tail <= 0.3 * total && b.h > 2 * b.w ? body : st;
  }
  // 横にも たてにも 大きく動く線が、どれだけ 曲がっているか（v）と、書いた字の どの高さから 始まるか（top、0 = いちばん上）。
  // minW・minH より小さい線（はね・反りが 大きいだけの 横線や たて線）は、0 と数える
  function bends(list, minW, minH) {
    var all = box([].concat.apply([], list));
    return list.map(trimHook).map(function (st) {
      var b = box(st), top = (b.y0 - all.y0) / (all.h || 1);
      if (b.w < minW * all.w || b.h < minH * all.h) return { v: 0, top: top };
      var p = st[0], q = st[st.length - 1], len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return { v: Math.max.apply(null, st.map(function (m) { return Math.abs((q[0] - p[0]) * (p[1] - m[1]) - (p[0] - m[0]) * (q[1] - p[1])) / len; })) / len, top: top };
    });
  }
  // 右の形: ななめの線が 横線より上から始まって 左下へ長くのび、その右下に 口（たて・折れ・横）がある。
  // 石（ななめが 横線から始まる）・左（折れがない）・古（たてが まっすぐ）・布（下を とじる横線がない）は 通さない
  function looksMigi(list) {
    if (list.length !== 5) return false;
    var all = box([].concat.apply([], list)), W = all.w || 1, H = all.h || 1, i;
    var b = list.map(function (st) { return box(st); }), used = {};
    var flat = function (k) { return b[k].h <= 0.4 * b[k].w; };
    // いちばん上の 長い横線
    var top = -1;
    for (i = 0; i < 5; i++) if (flat(i) && b[i].w >= 0.4 * W && (b[i].y0 + b[i].y1) / 2 < all.y0 + 0.5 * H && (top < 0 || b[i].y0 < b[top].y0)) top = i;
    if (top < 0) return false;
    used[top] = true;
    var topY = (b[top].y0 + b[top].y1) / 2;
    // 横線の上から 左下へ のびる ななめの線
    var slash = -1;
    for (i = 0; i < 5; i++) {
      var s = list[i], p = s[0], q = s[s.length - 1];
      if (p[1] > q[1]) { var x = p; p = q; q = x; }
      if (!used[i] && p[0] - q[0] >= 0.25 * W && b[i].h >= 0.6 * H && topY - p[1] >= 0.2 * H && q[1] >= all.y0 + 0.65 * H) slash = i;
    }
    if (slash < 0) return false;
    used[slash] = true;
    // のこりの3本が 口: 折れた線が1本、その左に たての線、下に 横の線
    var rest = [0, 1, 2, 3, 4].filter(function (k) { return !used[k]; });
    var bent = rest.filter(function (k) { return b[k].w >= 0.15 * W && b[k].h >= 0.15 * H && bends([list[k]], 0, 0)[0].v >= 0.2; });
    if (bent.length !== 1) return false;
    var c = b[bent[0]], others = rest.filter(function (k) { return k !== bent[0]; });
    var low = others.filter(function (k) { return b[k].h <= 0.5 * b[k].w; }), side = others.filter(function (k) { return b[k].w <= 0.5 * b[k].h; });
    if (low.length !== 1 || side.length !== 1) return false;
    var l = b[low[0]], v = b[side[0]], corner = list[bent[0]], c0 = corner[0], c1 = corner[corner.length - 1];
    var mx = (v.x0 + v.x1) / 2, ly = (l.y0 + l.y1) / 2, near = 0.15;
    return c.y0 > topY && v.y0 > topY && c0[0] < c1[0] && c0[1] < c1[1] &&           // 折れは 左上から 右下へ
      Math.abs(mx - c.x0) <= near * W && Math.abs(v.y0 - c0[1]) <= near * H &&            // たては 折れの はじまりの 近く
      Math.abs(ly - v.y1) <= near * H && ly >= c.y0 + 0.6 * c.h &&                        // 横は 下を とじる
      l.w >= 0.5 * c.w && l.x0 <= c.x0 + 0.35 * c.w;
  }
  // 目の形: 上から下まで とどく 折れた線と たての線が 両わきにあり、間に 幅いっぱいの 横線が3本ある。
  // 巨（折れた線が まん中だけ）・且（下の線が 外へ 長く出る）は 通さない
  function looksMe(list) {
    if (list.length !== 5) return false;
    var all = box([].concat.apply([], list)), W = all.w || 1, H = all.h || 1;
    var b = list.map(box), bent = [], side = [], flat = [];
    for (var i = 0; i < 5; i++) {
      if (b[i].w >= 0.6 * W && b[i].h >= 0.8 * H) bent.push(i);
      else if (b[i].h >= 0.8 * H && b[i].w <= 0.25 * W) side.push(i);
      else if (b[i].w >= 0.6 * W && b[i].h <= 0.2 * H) flat.push(i);
    }
    if (bent.length !== 1 || side.length !== 1 || flat.length !== 3) return false;
    var c = b[bent[0]], v = b[side[0]], st = list[bent[0]], p = st[0], q = st[st.length - 1];
    if (p[1] > q[1]) { var x = p; p = q; q = x; }
    flat.sort(function (m, n) { return b[m].y0 + b[m].y1 - b[n].y0 - b[n].y1; });
    var at = flat.map(function (k) { return ((b[k].y0 + b[k].y1) / 2 - all.y0) / H; });
    if (at[0] < 0.15 || at[1] - at[0] < 0.12 || at[1] > 0.85 || at[2] < 0.85) return false;   // 中の2本は 上下から はなれている（わくの大きい巨は ちがう）
    return bends([st], 0, 0)[0].v >= 0.3 && q[0] - p[0] >= 0.6 * W && Math.abs((v.x0 + v.x1) / 2 - p[0]) <= 0.15 * W &&   // 折れは 左上から 右下へ
      flat.every(function (k) { return b[k].x1 <= c.x1 + 0.1 * W && b[k].x0 >= v.x0 - 0.1 * W; });
  }
  // 巨の形: 長い たての線と、いちばん上・いちばん下の 横線があり、折れた線は 上とも下とも はなれて まん中だけにある。
  // 返す値は、折れた線が 上下の横線から どれだけ はなれているか（せまい方。全体の高さとの割合）。巨の形でなければ 0。
  // 目は 折れた線が 上の横線をかねて 下まで とどくので、0 か マイナスになる
  function kyoGap(list) {
    if (list.length !== 5) return 0;
    var all = box([].concat.apply([], list)), W = all.w || 1, H = all.h || 1, b = list.map(box), i;
    var side = [], flat = [], bent = [];
    for (i = 0; i < 5; i++) {
      if (b[i].h >= 0.8 * H && b[i].w <= 0.35 * W) side.push(i);
      else if (b[i].w >= 0.4 * W && b[i].h <= 0.25 * H && bends([list[i]], 0, 0)[0].v <= 0.12) flat.push(i);
      else if (b[i].w >= 0.4 * W && b[i].h >= 0.15 * H && bends([list[i]], 0, 0)[0].v >= 0.15) bent.push(i);
    }
    if (side.length !== 1 || flat.length !== 3 || bent.length !== 1) return 0;
    var mid = function (k) { return (b[k].y0 + b[k].y1) / 2; };
    flat.sort(function (m, n) { return mid(m) - mid(n); });
    var st = list[bent[0]], p = st[0], q = st[st.length - 1];
    if (p[1] > q[1]) { var x = p; p = q; q = x; }
    if (q[0] - p[0] < 0.3 * W) return 0;   // 折れは 左上から 右下へ
    // 書き始めが 低くても、折れた線の いちばん高い所が 上の横線の あたりまで とどくなら、上の辺が 右上がりの 目かもしれない
    if (b[bent[0]].y0 - mid(flat[0]) < 0.06 * H) return 0;
    return Math.min(p[1] - mid(flat[0]), mid(flat[2]) - q[1]) / H;
  }
  // 失・矢の形なら、まん中の ななめの線が 上の横線から どれだけ 上へ出ているか（全体の高さとの割合）。ちがう形なら null。
  // 上の横線・長い横線・左上の短い線・左へはらう線・右へはらう線の 5本。央・史（折れた線がある）は 通さない
  function topOut(list) {
    if (list.length !== 5) return null;
    var all = box([].concat.apply([], list)), W = all.w || 1, H = all.h || 1, b = list.map(box), i;
    var flat = [], rest = [];
    for (i = 0; i < 5; i++) (b[i].h <= 0.35 * b[i].w && b[i].w >= 0.35 * W && bends([list[i]], 0, 0)[0].v <= 0.08 ? flat : rest).push(i);   // 折れた線（浅い央）は 横線と みなさない
    if (flat.length !== 2) return null;
    flat.sort(function (m, n) { return b[m].y0 + b[m].y1 - b[n].y0 - b[n].y1; });
    var up = b[flat[0]], low = b[flat[1]], uy = (up.y0 + up.y1) / 2, ly = (low.y0 + low.y1) / 2;
    var ends = function (k) { var s = list[k], p = s[0], q = s[s.length - 1]; return p[1] <= q[1] ? [p, q] : [q, p]; };
    var nobi = rest.filter(function (k) { var e = ends(k); return b[k].h >= 0.6 * H && e[1][0] < e[0][0] && e[1][1] > ly + 0.2 * H; });
    if (nobi.length !== 1) return null;
    var c = ends(nobi[0]), others = rest.filter(function (k) { return k !== nobi[0]; });
    var tick = others.filter(function (k) { var e = ends(k); return b[k].h <= 0.4 * H && e[0][1] <= uy && e[1][1] < ly && e[0][0] < c[0][0] - 0.1 * W && e[1][0] <= e[0][0] + 0.05 * W; });
    var harai = others.filter(function (k) { var e = ends(k); return e[0][1] >= ly - 0.15 * H && e[1][0] - e[0][0] >= 0.2 * W && e[1][1] - e[0][1] >= 0.15 * H; });
    if (tick.length !== 1 || harai.length !== 1 || ly - uy < 0.12 * H) return null;
    return (uy - c[0][1]) / H;
  }
  // near: 僅差のときだけ 助ける（差が大きければ まちがいのまま）。
  // retryOnly: この字が 上にいるときは 正解にせず、差が FAR 倍までなら 書き直しにする（それより大きければ まちがいのまま）
  var FAR = 1.5;
  var RESCUE = {
    '右': { rival: '左在石古', sure: looksMigi },
    '目': { rival: '巨', near: true, sure: looksMe },
    // 失は 上へ はっきり出る。矢は 出ない
    '失': { rival: '央矢', near: true, sure: function (list) { var o = topOut(list); return o !== null && o >= 0.12; } },
    '矢': { rival: '失', near: true, sure: function (list) { var o = topOut(list); return o !== null && o <= 0.05; } },
    // 五: 折れた線が 1本だけで、上の横線より 下から始まる（互は 折れた線が2本、丑は いちばん上から 折れる）
    '五': { rival: '王互', retryOnly: '互', sure: function (list) {
      var bent = bends(list, 0.25, 0.32).filter(function (b) { return b.v >= 0.2; });
      return bent.length === 1 && bent[0].top >= 0.2;
    } },
    // 王: 折れた線が ない。五の3画目が 短くても 見のがさないように、小さめの線も 調べる
    '王': { rival: '五', sure: function (list) { return bends(list, 0.2, 0.15).every(function (b) { return b.v <= 0.12; }); } }
  };
  // 読み取りは 出題の字でも、形が はっきり 別の字なら その字を返す（目の問題の 巨）
  function shapeVeto(ch, paths) {
    if (ch !== '目' || !paths || paths.some(function (s) { return !s.length; })) return null;
    return kyoGap(paths) >= 0.1 ? '巨' : null;
  }
  // true = 似た字（seenAs）に 読まれたけれど、形は はっきり 出題の字（調べられないときは false）
  function shapeRescue(ch, seenAs, paths) {
    var p = RESCUE.hasOwnProperty(ch) && RESCUE[ch];
    if (!p || p.rival.indexOf(seenAs) < 0 || !paths || !paths.length || paths.some(function (s) { return !s.length; })) return false;
    return p.sure(paths);
  }

  function judge(candidates, answer, opts) {
    opts = opts || {};
    var ratio = opts.ratio || 1.25;
    if (!candidates.length) return { result: 'retry', rank: -1, reason: 'empty' };
    var rank = -1;
    for (var i = 0; i < candidates.length; i++) if (candidates[i].char === answer) { rank = i; break; }
    var veto = rank >= 0 && shapeVeto(answer, opts.paths);
    if (veto) return { result: 'wrong', rank: rank, seenAs: veto, veto: true };
    if (rank === 0) {
      if (opts.std && !strokeOk(answer, opts.std, opts.strokes)) return { result: 'retry', rank: 0, reason: 'strokes' };
      return { result: 'correct', rank: 0 };
    }
    var r = rank > 0 ? candidates[rank].score / candidates[0].score : Infinity;
    // RESCUE の字：上位が 決めた似た字だけで、画数も形も 出題の字なら、僅差は 正解、差が大きければ 書き直し（まちがいには しない）
    if (rank > 0 && candidates.slice(0, rank).every(function (c) { return RESCUE.hasOwnProperty(answer) && RESCUE[answer].rival.indexOf(c.char) >= 0; }) && (!opts.std || strokeOk(answer, opts.std, opts.strokes)) && shapeRescue(answer, candidates[0].char, opts.paths)) {
      var rule = RESCUE[answer], only = !!rule.retryOnly && candidates.slice(0, rank).some(function (c) { return rule.retryOnly.indexOf(c.char) >= 0; });
      if (r <= (only ? FAR : rule.near ? ratio : Infinity)) return { result: r <= ratio && !only ? 'correct' : 'retry', rank: rank, ratio: r, seenAs: candidates[0].char, rescued: true };
    }
    if (r <= ratio) return { result: 'retry', rank: rank, ratio: r, seenAs: candidates[0].char };
    return { result: 'wrong', rank: rank, ratio: r, seenAs: candidates[0].char };
  }

  /*
   * 手本の管理
   *  base:     同梱の参照パターン（KanjiCanvas）
   *  extras:   手書きで登録した手本（字ごとに複数可）
   *  replaced: 元の手本が壊れているため、登録した手本があれば元を使わない字
   */
  var base = null, extras = [], kvgRefs = [], candidateSet = null, useExtras = true, useKvg = true;
  var replaced = {};
  // 元の手本（ref-patterns.js）が まだ届いていなければ、空のまま つかまずに 待つ。手本と候補の設定は 覚えておき、届いてから 使う
  function takeBase() {
    if (!base && KC.refPatterns && KC.refPatterns.length) base = KC.refPatterns;
    return !!base;
  }
  function rebuild() {
    if (!takeBase()) return 0;
    var covered = {};
    if (useExtras) extras.forEach(function (p) { covered[p[0]] = true; });
    if (useKvg) kvgRefs.forEach(function (p) { covered[p[0]] = true; });
    var inSet = function (p) { return !candidateSet || candidateSet[p[0]]; };
    var list = base.filter(function (p) {
      if (!inSet(p)) return false;
      if (replaced[p[0]] && covered[p[0]]) return false;
      return true;
    });
    if (useKvg) list = list.concat(kvgRefs.filter(inSet));
    if (useExtras) list = list.concat(extras.filter(inSet));
    KC.refPatterns = list;
    return list.length;
  }
  // KanjiVG から作った手本（[字, 画数, 特徴量] の配列）
  function setKvgRefs(list) {
    kvgRefs = list.map(function (p) { return [p[0], p[1], p[2], 'kvg']; });
    rebuild();
    return kvgRefs.length;
  }
  function setUseKvg(v) { useKvg = !!v; rebuild(); }
  // 認識対象の文字を絞り込む（例：常用漢字のみ）。null で全パターンに戻す。
  function setCandidateSet(chars) {
    candidateSet = null;
    if (chars) { candidateSet = {}; Array.from(chars).forEach(function (c) { candidateSet[c] = true; }); }
    if (!takeBase()) return 0;
    rebuild();
    return base.filter(function (p) { return !candidateSet || candidateSet[p[0]]; }).length;
  }
  function addPatterns(list) { extras = extras.concat(list); rebuild(); return extras.length; }
  function clearPatterns() { extras = []; rebuild(); }
  function setExtras(list) { extras = list.slice(); rebuild(); return extras.length; }
  function setUseExtras(v) { useExtras = !!v; rebuild(); }
  function setReplaced(chars) { replaced = {}; Array.from(chars).forEach(function (c) { replaced[c] = true; }); rebuild(); }

  function setStrokePenalty(v) { strokePenalty = v; }
  function setUserWeight(v) { userWeight = v; }
  function setUserStrict(v) { userStrict = !!v; }

  var api = {
    recognize: recognize, judge: judge, strokeOk: strokeOk, shapeRescue: shapeRescue, resample: resample, features: features,
    setCandidateSet: setCandidateSet, setStrokePenalty: setStrokePenalty, setUserWeight: setUserWeight, setUserStrict: setUserStrict,
    makePattern: makePattern, addPatterns: addPatterns, clearPatterns: clearPatterns,
    setExtras: setExtras, setUseExtras: setUseExtras, setReplaced: setReplaced,
    setKvgRefs: setKvgRefs, setUseKvg: setUseKvg
  };
  root.PopKanjiRecognizer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
