/*
 * かんじのたね Service Worker（1回開いたら 通信がなくても使えるようにする）
 * build.sh が バージョンと index.html の script の一覧を書きこんで、書き出し先に sw.js として置く。
 *  - バージョンごとにキャッシュの名前を変える（kt-shell-<版> / kt-run-<版>）。新しい版が使われはじめたら 古いキャッシュは消す
 *  - アプリの本体（index.html・js・手本・小学校の問題）は はじめに とっておく（precache）
 *  - 大きいファイル（中学からの手本・準1級/1級の手本・漢検の問題）は、使ったときに とっておく（runtime）
 *  - ページ（index.html）は 通信を先に使い、つながらないときだけ とっておいたものを出す（古いページと新しい js が まざらない）
 *  - ほかのサイトへの通信（判定ミスの報告 script.google.com など）には さわらない（いつも通信する）
 */
'use strict';
var VERSION = '2026.12.29-2153';
var SHELL = 'kt-shell-' + VERSION, RUN = 'kt-run-' + VERSION;
var V = '?v=' + VERSION;
// index.html の <script src> （build.sh が index.html から取り出す。?v= 付き）
var PAGE_JS = ["vendor/kanjicanvas/kanji-canvas.js?v=2026.12.29-2153","js/joyo.js?v=2026.12.29-2153","js/recognizer.js?v=2026.12.29-2153","js/store.js?v=2026.12.29-2153","js/pad.js?v=2026.12.29-2153","js/stroke-counts.js?v=2026.12.29-2153","js/grades.js?v=2026.12.29-2153","js/app.js?v=2026.12.29-2153"];
// あとから読むもの（app.js の loadScript と同じ URL）
var LATER_JS = ['vendor/kanjicanvas/ref-patterns.js', 'vendor/kanjivg-refs/kvg-refs.js', 'vendor/kanjivg-refs/kvg-refs-variants.js',
  'q/1.js', 'q/2.js', 'q/3.js', 'q/4.js', 'q/5.js', 'q/6.js'].map(function (u) { return u + V; });
var PLAIN = ['manifest.webmanifest', 'icons/icon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/qr.svg'];
var NAV_TIMEOUT = 6000;

// 頼んだファイルが本当に届いたか。学校のフィルターや Wi-Fi の案内ページが 代わりに返ることがあり、それは とっておかない
// js は 大きさも くらべる（空や 途中までのファイルを とっておくと、次の版まで 直らないため）
var SIZES = {"js/app.js":151859,"js/extra-samples.js":121,"js/grades.js":36804,"js/joyo.js":6513,"js/pad.js":5781,"js/recognizer.js":23431,"js/store.js":5726,"js/stroke-counts.js":18721,"q/1.js":48183,"q/10.js":132555,"q/11.js":430789,"q/12.js":821750,"q/2.js":91610,"q/3.js":117781,"q/4.js":120124,"q/5.js":119369,"q/6.js":117145,"q/7.js":228390,"q/8.js":205537,"q/9.js":245413,"vendor/kanjicanvas/kanji-canvas.js":34161,"vendor/kanjicanvas/ref-patterns.js":2152473,"vendor/kanjivg-refs/kvg-refs-11.js":3250656,"vendor/kanjivg-refs/kvg-refs-12.js":8167528,"vendor/kanjivg-refs/kvg-refs-mid.js":4012013,"vendor/kanjivg-refs/kvg-refs-variants.js":275858,"vendor/kanjivg-refs/kvg-refs.js":3337941};
function good(url, r) {
  var type = (r && r.headers.get('content-type')) || '';
  if (!r || !r.ok || r.type !== 'basic' || /text\/html/i.test(type)) return Promise.resolve(false);
  var path = new URL(url, self.registration.scope).href.slice(self.registration.scope.length).split(/[?#]/)[0];
  if (!/\.js$/.test(path)) return Promise.resolve(true);
  if (!/javascript/i.test(type)) return Promise.resolve(false);
  if (!SIZES[path]) return Promise.resolve(true);
  return r.clone().arrayBuffer().then(function (b) { return b.byteLength === SIZES[path]; }, function () { return false; });
}
// 返事が 60秒 来なければ あきらめる（届きはじめたら、おそくても 最後まで待つ）
function ask(u, mode) {
  var stop = new AbortController(), t = setTimeout(function () { stop.abort(); }, 60000);
  return fetch(new Request(u, { cache: mode }), { signal: stop.signal }).then(function (r) { clearTimeout(t); return r; }, function (e) { clearTimeout(t); throw e; });
}
// はじめに とっておくファイル。ちがうものが返ったら、ブラウザのキャッシュを使わずに もう一度だけ取る。だめなら 入れなおしは つぎの機会に
function keep(c, u, mode) {
  return ask(u, mode || 'default').then(function (r) {
    return good(u, r).then(function (ok) {
      if (ok) return r;
      return ask(u, 'reload').then(function (r2) { return good(u, r2).then(function (ok2) { if (!ok2) throw new Error('bad ' + u); return r2; }); });
    });
  }).then(function (r) { return c.put(u, r); });
}
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) {
    // ページは HTTP のキャッシュを使わずに取り、この版のページかどうか たしかめてから入れる（ちがう版なら入れなおしは つぎの機会に）
    return fetch(new Request('./', { cache: 'no-cache' })).then(function (r) {
      if (!r.ok) throw new Error('index ' + r.status);
      return r.clone().text().then(function (t) {
        if (t.indexOf(V) < 0) throw new Error('index is not ' + VERSION);
        return c.put('./', r);
      });
    }).then(function () {
      return Promise.all(PAGE_JS.concat(LATER_JS).map(function (u) { return keep(c, u); }).concat(PLAIN.map(function (u) { return keep(c, u, 'no-cache'); })));
    });
  }));
});

// 更新のとちゅうは、新しいページが読んだファイルを 古い Service Worker が 古いキャッシュに入れている。消す前に この版のものだけ 移す
function moveRun(name) {
  if (!/^kt-run-/.test(name)) return Promise.resolve();
  return Promise.all([caches.open(name), caches.open(RUN)]).then(function (cs) {
    return cs[0].keys().then(function (reqs) {
      return Promise.all(reqs.filter(function (q) { return q.url.slice(-V.length) === V; }).map(function (q) {
        return fromCache(q).then(function (hit) {   // 本体のファイルは もう とっておいてあるので、二重に入れない
          return hit ? null : cs[0].match(q).then(function (r) { return good(q.url, r).then(function (ok) { return ok ? cs[1].put(q, r) : null; }); });
        });
      }));
    });
  });
}
// ページが もう読んだファイルで、まだ とっておいていないものを とっておく（はじめて開いたときは Service Worker が動く前に読んでいる）
function keepUsed(list) {
  return Promise.all(list.filter(function (u) { return typeof u === 'string' && SIZES[u]; }).map(function (u) {
    return fromCache(u + V).then(function (hit) {
      return hit ? null : caches.open(RUN).then(function (c) { return keep(c, u + V); });
    }).catch(function () {});
  }));
}

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return /^kt-/.test(k) && k !== SHELL && k !== RUN; }).map(function (k) {
      return moveRun(k).catch(function () {}).then(function () { return caches.delete(k); });
    }));
  }).then(function () { return self.clients.claim(); }));
});

// ページから: { type: 'skipWaiting', ifVersion } … 待っている新しい版を すぐ使う（ifVersion があれば、その版のページのときだけ）
self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type === 'skipWaiting' && (!d.ifVersion || d.ifVersion === VERSION)) self.skipWaiting();
  if (d.type === 'used' && d.version === VERSION && Array.isArray(d.files)) e.waitUntil(keepUsed(d.files));
  if (d.type === 'version' && e.ports && e.ports[0]) e.ports[0].postMessage(VERSION);
});

function fromCache(req, opt) {
  return caches.open(SHELL).then(function (c) { return c.match(req, opt); }).then(function (r) {
    return r || caches.open(RUN).then(function (c) { return c.match(req, opt); });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // ほかのサイトには さわらない
  var scope = self.registration.scope;
  if (req.url.indexOf(scope) !== 0) return;
  var path = req.url.slice(scope.length).split(/[?#]/)[0];
  if (path === 'sw.js') return;

  if (req.mode === 'navigate') {
    // ページ: 通信が先。つながらない・おそいときは とっておいたページ（この版の js と組になっているもの）
    var isApp = path === '' || path === 'index.html';
    e.respondWith(new Promise(function (resolve, reject) {
      var settled = false;
      function fallback(err) {
        if (!isApp) { if (!settled) { settled = true; reject(err); } return; }
        fromCache('./').then(function (r) {
          if (settled) return;
          if (r) { settled = true; resolve(r); } else if (err) { settled = true; reject(err); }
        });
      }
      var t = setTimeout(function () { fallback(null); }, NAV_TIMEOUT);
      fetch(new Request(req, { cache: 'no-cache' })).then(function (r) {
        clearTimeout(t);
        if (!settled) { settled = true; resolve(r); }
      }, function (err) { clearTimeout(t); fallback(err || new Error('offline')); });
    }));
    return;
  }

  // ほかのファイル: とっておいたものが先（?v= 付きなので 版がちがえば 別のファイル）。なければ通信して とっておく
  // &r= が付いているのは、ページの読みなおし（app.js の loadScript）。通信を先にして、届いたら もとの URL で とっておく
  var again = /[?&]r=\d+/.test(req.url), key = req.url.replace(/[?&]r=\d+/, '');
  function load() {
    return fetch(req).then(function (r) {
      var copy = r.clone();
      e.waitUntil(good(req.url, copy).then(function (ok) {
        return ok ? caches.open(RUN).then(function (c) { return c.put(key, copy); }) : null;
      }).catch(function () {}));
      return r;
    });
  }
  e.respondWith(again ? load().catch(function (err) {
    return fromCache(key).then(function (hit) { if (hit) return hit; throw err; });
  }) : fromCache(req).then(function (hit) { return hit || load(); }));
});
