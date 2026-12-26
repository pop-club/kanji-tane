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
   *               五と王だけは、2位でも僅差で形が合えば "correct"（rescued: true。下の shapeRescue）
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
   * 似た字の対策：出題の字がこの表にあるときだけ、書いた線の形を調べる（書き順には よらない）。
   * 形が合わなければ「まちがい」にはせず、書き直しにする（reason: 'shape'、pair: 型）。
   * しきい値は 合成の筆跡で決めた仮の値。指やペンの実例で 確かめてから 公開する。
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
  var SHAPE = {
    // 長さ比：上の横線 ÷ 下の横線（横線が ちょうど2本のときだけ 分かる）
    length: function (list) {
      var h = list.map(box).filter(function (b) { return b.w > 2 * b.h; }).sort(function (p, q) { return p.y0 - q.y0; });
      return h.length === 2 ? h[0].w / h[1].w : null;
    },
    // 折れ：横にも たてにも 大きく動いて 曲がる線（五の3画目）が、どれだけ 曲がっているか。
    // はね・反りが 大きいだけの 横線や たて線は、数えない
    bend: function (list) {
      var all = box([].concat.apply([], list));
      return Math.max.apply(null, list.map(trimHook).map(function (st) {
        var b = box(st);
        if (b.w < 0.25 * all.w || b.h < 0.32 * all.h) return 0;
        var p = st[0], q = st[st.length - 1], len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return Math.max.apply(null, st.map(function (m) { return Math.abs((q[0] - p[0]) * (p[1] - m[1]) - (p[0] - m[0]) * (q[1] - p[1])) / len; })) / len;
      }));
    },
    // 位置：いちばん下まで とどく線の 書きはじめの高さ（字の上から の割合）
    start: function (list) {
      var boxes = list.map(box), top = Math.min.apply(null, boxes.map(function (b) { return b.y0; })), bottom = Math.max.apply(null, boxes.map(function (b) { return b.y1; }));
      var low = 0;
      boxes.forEach(function (b, i) { if (b.y1 > boxes[low].y1) low = i; });
      var st = list[low];
      return (box(st.slice(0, Math.ceil(st.length / 4))).y0 - top) / (bottom - top || 1);
    }
  };
  var PAIRS = {
    '土': { type: 'length', ok: function (v) { return v < 1; } },
    '士': { type: 'length', ok: function (v) { return v > 1; } },
    // sure と rival：1位が rival でも、形が はっきり 出題の字なら 助ける（rescue）。sure は ok より きびしい
    '五': { type: 'bend', ok: function (v) { return v > 0.12; }, rival: '王', sure: function (v) { return v >= 0.2; } },
    '王': { type: 'bend', ok: function (v) { return v < 0.2; }, rival: '五', sure: function (v) { return v <= 0.12; } },
    '己': { type: 'start', ok: function (v) { return v > 0.25; } }
  };
  function shapeValue(p, paths) {
    if (!p || !paths || !paths.length || paths.some(function (s) { return !s.length; })) return null;
    return SHAPE[p.type](paths);
  }
  // true = 形は 出題の字として 通る（表にない字・調べられないときも true）
  function shapeOk(ch, paths) {
    var p = PAIRS.hasOwnProperty(ch) && PAIRS[ch], v = shapeValue(p, paths);
    return v === null || p.ok(v);
  }
  // true = 似た字（seenAs）に 読まれたけれど、形は はっきり 出題の字（調べられないときは false）
  function shapeRescue(ch, seenAs, paths) {
    var p = PAIRS.hasOwnProperty(ch) && PAIRS[ch];
    if (!p || !p.sure || p.rival !== seenAs) return false;
    var v = shapeValue(p, paths);
    return v !== null && p.sure(v);
  }

  function judge(candidates, answer, opts) {
    opts = opts || {};
    var ratio = opts.ratio || 1.25;
    if (!candidates.length) return { result: 'retry', rank: -1, reason: 'empty' };
    var rank = -1;
    for (var i = 0; i < candidates.length; i++) if (candidates[i].char === answer) { rank = i; break; }
    if (rank === 0) {
      if (opts.std && !strokeOk(answer, opts.std, opts.strokes)) return { result: 'retry', rank: 0, reason: 'strokes' };
      if (!shapeOk(answer, opts.paths)) return { result: 'retry', rank: 0, reason: 'shape', pair: PAIRS[answer].type };
      return { result: 'correct', rank: 0 };
    }
    var r = rank > 0 ? candidates[rank].score / candidates[0].score : Infinity;
    // 五と王：2位が出題の字で、画数も形も 出題の字なら、僅差は 正解、差が大きければ 書き直し（まちがいには しない）
    if (rank === 1 && (!opts.std || strokeOk(answer, opts.std, opts.strokes)) && shapeRescue(answer, candidates[0].char, opts.paths)) {
      return { result: r <= ratio ? 'correct' : 'retry', rank: rank, ratio: r, seenAs: candidates[0].char, rescued: true };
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
  function rebuild() {
    if (!base) base = KC.refPatterns;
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
    if (!base) base = KC.refPatterns;
    candidateSet = null;
    if (chars) { candidateSet = {}; Array.from(chars).forEach(function (c) { candidateSet[c] = true; }); }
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
    recognize: recognize, judge: judge, strokeOk: strokeOk, shapeOk: shapeOk, resample: resample, features: features,
    setCandidateSet: setCandidateSet, setStrokePenalty: setStrokePenalty, setUserWeight: setUserWeight, setUserStrict: setUserStrict,
    makePattern: makePattern, addPatterns: addPatterns, clearPatterns: clearPatterns,
    setExtras: setExtras, setUseExtras: setUseExtras, setReplaced: setReplaced,
    setKvgRefs: setKvgRefs, setUseKvg: setUseKvg
  };
  root.PopKanjiRecognizer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
