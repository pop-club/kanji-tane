// 全13区分の「起動 → 1問書く → 判定」と、画数の判定・「𠮟」の回帰テスト
// usage: node tests/e2e.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const repo = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-test-'));
for (const f of ['app.html', 'index.html', 'sw.js', 'manifest.webmanifest', 'build.sh', 'js', 'data', 'vendor', 'icons', 'tools', ...fs.readdirSync(repo).filter((n) => /^google.*\.html$/.test(n))]) {
  fs.cpSync(path.join(repo, f), path.join(tmp, f), { recursive: true });
}
execFileSync('sh', ['build.sh'], { cwd: tmp });
const site = path.join(tmp, 'build');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
let fault = null;   // (url, res) => true なら、このサーバーが わざと ちがう返事をした（または 返事をしない）
const server = http.createServer((req, res) => {
  if (fault && fault(req.url, res)) return;
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(site, p === '/' ? 'index.html' : p);
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

let browser, base, failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  → ' + detail));
}

async function open(mode, more) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, ...more });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // 出題の順を毎回同じにする
  await page.addInitScript(() => { let s = 1; Math.random = () => (s = (s * 48271) % 2147483647) / 2147483647; });
  await page.goto(base);
  await page.click(`#modeSw button[data-m=${mode}]`);
  return page;
}
const ready = (page, pad, button) => page.waitForFunction(([p, b]) => {
  const c = document.querySelector(p + ' canvas');
  return c && c.getBoundingClientRect().width > 0 && !document.querySelector('#loadstate').textContent && document.querySelector(b);
}, [pad, button], { timeout: 90000 });

// その字の手本の筆跡。split = 一番長い画を2つに分ける（形は同じで画数が1つ多くなる）
function strokesOf(page, ch, split, count) {
  return page.evaluate(([c, sp, cnt]) => {
    const lists = ['POPKANJI_KVG_REFS', 'POPKANJI_KVG_REFS_MID', 'POPKANJI_KVG_REFS_11', 'POPKANJI_KVG_REFS_12'];
    let st = null;
    for (const n of lists) { const hit = (window[n] || []).find((p) => p[0] === c && (!cnt || p[1] === cnt)); if (hit) { st = hit[2].map((x) => x.slice()); break; } }
    if (st && sp) {
      let i = 0; st.forEach((x, k) => { if (x.length > st[i].length) i = k; });
      const m = Math.floor(st[i].length / 2);
      st.splice(i, 1, st[i].slice(0, m + 1), st[i].slice(m));
    }
    return st;
  }, [ch, !!split, count || 0]);
}
async function write(page, pad, strokes) {
  const b = await page.locator(pad + ' canvas').boundingBox();
  const all = strokes.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, k = 0.8 / Math.max(w, h);
  for (const st of strokes) {
    const pts = st.map(([x, y]) => [b.x + ((1 - w * k) / 2 + (x - x0) * k) * b.width, b.y + ((1 - h * k) / 2 + (y - y0) * k) * b.height]);
    await page.mouse.move(...pts[0]); await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(...p);
    await page.mouse.up();
  }
}
// IndexedDB に保存された1字の記録
const record = (page, ch) => page.evaluate((c) => new Promise((done) => {
  const open = indexedDB.open('popkanji');
  open.onsuccess = () => {
    const db = open.result;
    const q = db.transaction('kanji').objectStore('kanji').getAll();
    q.onsuccess = () => done(q.result.find((r) => r.char === c) || null);
  };
}), ch);
const targetChar = (page) => page.evaluate(() => Array.from(document.querySelector('#tQ').dataset.qid.split('-')[1])[0]);
async function answer(page, strokes) {
  await write(page, '#tPad', strokes);
  await page.click('#tAnswer');
  await page.waitForSelector('#tFb:not([hidden])');
  return (await page.locator('#tFb').innerText()).replace(/\s+/g, ' ');
}
async function startGrade(level, mode) {
  const page = await open(mode);
  await page.goto(base + '#grade');
  await page.click(`#gList .grade[data-g="${level}"]`);
  await page.click('#gStart');
  await ready(page, '#tPad', '#v-test:not([hidden])');
  return page;
}
// にがてリストで字を1つ選んでテストする
async function startChar(ch, tab, mode) {
  const page = await open(mode);
  await page.goto(base + '#weak');
  await page.locator('#wTabs button').nth(tab).click();
  await page.locator('#wGroups button').filter({ hasText: ch }).first().click();
  await page.click('#wTest');
  await ready(page, '#tPad', '#v-test:not([hidden])');
  return page;
}

async function main() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();

  console.log('全13区分: 起動して1問を判定まで');
  for (const level of [1, 2, 3, 4, 5, 6, 65, 7, 8, 9, 10, 11, 12]) {
    const page = await startGrade(level, level <= 6 ? 'sho' : 'kanken');
    const ch = await targetChar(page);
    const fb = await answer(page, await strokesOf(page, ch));
    check(`区分 ${level}: ${ch} を正しく書くと正解`, /せいかい！|正解！/.test(fb) && !page.errors.length, fb.slice(0, 60) + ' ' + page.errors.join());
    await page.context().close();
  }

  console.log('サロゲートペアの字');
  {
    const page = await startChar('𠮟', 4, 'kanken');   // 4 = 2級のタブ
    const fb = await answer(page, await strokesOf(page, '𠮟'));
    check('𠮟 を正しく書くと正解', /正解！/.test(fb), fb.slice(0, 60));
    await page.context().close();
  }

  console.log('五と王（似た字）');
  {
    const line = (...p) => p.slice(1).flatMap((q, i) => Array.from({ length: 9 }, (_, t) => [p[i][0] + (q[0] - p[i][0]) * t / 8, p[i][1] + (q[1] - p[i][1]) * t / 8]));
    // 正しい五だけれど、読み取りの1位が 王 になる形
    const go = [line([25, 22], [81, 21]), line([54, 22], [46, 90]), line([30, 54], [74, 53], [78, 57], [74, 90]), line([15, 90], [94, 90])];
    const ou = [line([25, 22], [82, 21]), line([29, 53], [79, 52]), line([54, 22], [54, 90]), line([15, 90], [94, 90])];
    const hane = [ou[0], ou[1], line([54, 22], [54, 90], [38, 80]), ou[3]];
    for (const [name, ch, st, want] of [['五の問題に 王と読まれやすい五', '五', go, true], ['五の問題に 王', '五', ou, false], ['五の問題に はねの大きい王', '五', hane, false],
      ['王の問題に 王', '王', ou, true], ['王の問題に はねの大きい王', '王', hane, true]]) {
      const page = await startChar(ch, 0, 'sho');
      const fb = await answer(page, st);
      if (st === go && ch === '五') {
        const top = await page.evaluate((s) => window.PopKanjiRecognizer.recognize(s, { width: 109, height: 109 }, 3)[0].char, go);
        check('前提: この五は 読み取りの1位が 王', top === '王', top);
      }
      check(name + (want ? ' → 正解' : ' → 正解にしない'), /せいかい！|正解！/.test(fb) === want && !page.errors.length, fb.slice(0, 60) + page.errors.join());
      await page.context().close();
    }
  }

  console.log('右と 似た字');
  {
    const line = (...p) => p.slice(1).flatMap((q, i) => Array.from({ length: 9 }, (_, t) => [p[i][0] + (q[0] - p[i][0]) * t / 8, p[i][1] + (q[1] - p[i][1]) * t / 8]));
    // 正しい右だけれど、読み取りの1位が 石や左 になる形
    const migi = [line([49, 12], [43, 58], [8, 88]), line([21, 40], [85, 40]), line([37, 59], [35, 88]), line([37, 59], [78, 59], [74, 88]), line([35, 88], [75, 87])];
    const ishi = [line([14, 18], [94, 18]), line([50, 19], [42, 52], [8, 82]), migi[2], migi[3], migi[4]];
    for (const [name, st, want] of [['右の問題に 読みまちがえられやすい右', migi, true], ['右の問題に 石', ishi, false], ['右の問題に 左', null, false]]) {
      const page = await startChar('右', 0, 'sho');
      const fb = await answer(page, st || await strokesOf(page, '左'));
      if (want) {
        const top = await page.evaluate((s) => window.PopKanjiRecognizer.recognize(s, { width: 109, height: 109 }, 3)[0].char, st);
        check('前提: この右は 読み取りの1位が 右ではない', top !== '右', top);
      }
      check(name + (want ? ' → 正解' : ' → 正解にしない'), /せいかい！|正解！/.test(fb) === want && !page.errors.length, fb.slice(0, 60) + page.errors.join());
      await page.context().close();
    }
  }

  console.log('許容5字（標準より1画少ない形も正解）');
  for (const [ch, std] of [['遜', 14], ['遡', 14], ['謎', 17], ['餌', 15], ['餅', 15]]) {
    for (const [name, count] of [['許容字形', std - 1], ['標準字形', std]]) {
      const page = await startChar(ch, 4, 'kanken');
      const fb = await answer(page, await strokesOf(page, ch, false, count));
      check(`${ch} を${name}（${count}画）で書くと正解`, /正解！/.test(fb) && !page.errors.length, fb.slice(0, 60) + page.errors.join());
      if (count < std) {
        const drawn = await page.evaluate(() => document.querySelector('#tCount').className);
        check(`${ch} の画数表示は ${count}画でも緑`, drawn.includes('ok'), drawn);
      }
      await page.context().close();
    }
  }
  {
    const page = await open('kanken');
    const other = await page.evaluate(() => [window.PopKanjiRecognizer.strokeOk('近', 7, 6), window.PopKanjiRecognizer.strokeOk('遜', 14, 12), window.PopKanjiRecognizer.strokeOk('遜', 14, 15)]);
    check('許容は5字の「1画少ない」だけ', other.every((x) => !x), JSON.stringify(other));
    await page.context().close();
  }

  for (const [ch, std] of [['遜', 14], ['餌', 15]]) {
    const page = await startChar(ch, 4, 'kanken');
    await answer(page, await strokesOf(page, ch, true, std));   // 1画多く書いて ヒントを出す
    await page.click('#tOrderBtn');
    const n = await page.locator('#tOrderPop svg').count();
    check(`${ch} の書き順が 絵で見られる`, n === 1, String(n));
    await page.context().close();
  }

  console.log('熟語テスト: 画数がちがうまま直らないとき');
  {
    const start = async () => {
      const page = await open('kanken');
      await page.goto(base + '#grade');
      await page.click('#gList .grade[data-g="65"]');
      await page.click('#gKind button[data-kind=word]');
      await page.click('#gStart');
      await ready(page, '#tPad', '#v-test:not([hidden])');
      return page;
    };
    let page = await start();   // 出題の順は毎回同じなので、一度「わからない」で答えの言葉を調べる
    await page.click('#tSkip');
    const word = Array.from((await page.locator('#tFb .ans.word').textContent()).trim());
    await page.context().close();
    page = await start();
    let fb = '';
    for (let i = 0; i < 3 && !(await page.locator('#tNext').isVisible()); i++) {
      for (const ch of word) {
        await write(page, '#tPad', await strokesOf(page, ch, true));
        await page.click('#tAnswer');
      }
      fb = (await page.locator('#tFb').innerText()).replace(/\s+/g, ' ');
    }
    check(`熟語 ${word.join('')}: 1画多いまま3回で不正解`, /画数が合わなかった|違ったよ/.test(fb) && await page.locator('#tNext').isVisible(), fb.slice(0, 80));
    await page.click('#tNext');
    const rec = await record(page, word[0]);
    const rec2 = await record(page, word[1]);
    check('熟語: 出題の字が「にがて」に入る', [rec, rec2].some((r) => r && r.status === 'weak'), JSON.stringify([rec && rec.status, rec2 && rec2.status]));
    await page.context().close();
  }

  console.log('読み取りの改善への協力（自動で送る）');
  {
    const sent = [];
    const setup = async (on) => {
      const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
      const page = await context.newPage();
      page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
      await page.route('https://report.invalid/**', (r) => { sent.push(JSON.parse(r.request().postData())); r.fulfill({ status: 200, body: '{"status":"success"}', headers: { 'Access-Control-Allow-Origin': '*' } }); });
      await page.addInitScript(() => { window.POPKANJI_REPORT_URL = 'https://report.invalid/exec'; let s = 1; Math.random = () => (s = (s * 48271) % 2147483647) / 2147483647; });
      await page.goto(base + '#data');
      if (on !== null) {
        page.once('dialog', (d) => (on ? d.accept() : d.dismiss()));
        await page.click('#dAuto');
      }
      return page;
    };
    const giveUp = async (page) => {
      await page.goto(base + '#weak');
      await page.locator('#wTabs button').nth(0).click();
      const chip = page.locator('#wGroups button').filter({ hasText: '大' }).first();
      if (await chip.getAttribute('aria-pressed') !== 'true') await chip.click();
      await page.click('#wTest');
      await ready(page, '#tPad', '#v-test:not([hidden])');
      for (let i = 0; i < 3; i++) await answer(page, await strokesOf(page, '大', true));
    };
    let page = await setup(null);
    check('はじめは オフ', !(await page.isChecked('#dAuto')), 'checked');
    await giveUp(page); await page.click('#tNext'); await page.waitForTimeout(500);
    check('オフのときは 何も送らない', sent.length === 0, String(sent.length));
    await page.context().close();
    page = await setup(false);
    check('確認で「いいえ」なら オフのまま', !(await page.isChecked('#dAuto')), 'checked');
    await page.context().close();
    page = await setup(true);
    check('確認して オンにできる', await page.isChecked('#dAuto'), 'unchecked');
    await giveUp(page);
    check('「次へ」の前は まだ送らない', sent.length === 0, String(sent.length));
    await page.click('#tNext'); await page.waitForTimeout(500);
    const d = sent[0] && sent[0].strokeData;
    check('直らなかった字を 1件送る', sent.length === 1 && sent[0].targetKanji === '大' && d.reportType === 'auto_gaveup' && d.auto === true && d.strokes.length === 4, JSON.stringify([sent.length, d && d.reportType]));
    await giveUp(page); await page.click('#tNext'); await page.waitForTimeout(500);
    check('同じ字は 1日1回', sent.length === 1, String(sent.length));
    await page.evaluate(() => localStorage.removeItem('kt-auto-count'));
    await giveUp(page);
    await page.click('#tMis'); await page.click('#tMis'); await page.waitForTimeout(500);
    await page.click('#tNext'); await page.waitForTimeout(500);
    check('報告ボタンを押した字は 二重に送らない', sent.length === 2 && !sent[1].strokeData.auto, JSON.stringify(sent.map((x) => x.strokeData.reportType)));
    await page.evaluate(() => { const d = new Date(); localStorage.setItem('kt-auto-count', d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + ':一二三四五'); });
    await giveUp(page); await page.click('#tNext'); await page.waitForTimeout(500);
    check('1日5字まで', sent.length === 2, String(sent.length));
    check('画面のエラーなし', !page.errors.length, page.errors.join());
    await page.context().close();

    // 熟語テスト：直らなかった字を 1問につき1字だけ送る
    const startWord = async (p) => {
      await p.click('#modeSw button[data-m=kanken]');
      await p.goto(base + '#grade');
      await p.click('#gList .grade[data-g="65"]');
      await p.click('#gKind button[data-kind=word]');
      await p.click('#gStart');
      await ready(p, '#tPad', '#v-test:not([hidden])');
    };
    sent.length = 0;
    page = await setup(true);
    await startWord(page);
    await page.click('#tSkip');
    const word = Array.from((await page.locator('#tFb .ans.word').textContent()).trim());
    await page.context().close();
    page = await setup(true);
    await startWord(page);
    for (let i = 0; i < 3 && !(await page.locator('#tNext').isVisible()); i++) {
      for (const ch of word) { await write(page, '#tPad', await strokesOf(page, ch, true)); await page.click('#tAnswer'); }
    }
    await page.click('#tNext'); await page.waitForTimeout(500);
    const w = sent[0];
    check(`熟語 ${word.join('')}: 1字だけ送る`, sent.length === 1 && word.includes(w.targetKanji) && w.strokeData.word === word.join('') && w.strokeData.auto && !page.errors.length,
      JSON.stringify([sent.length, w && w.targetKanji, w && w.strokeData.word, page.errors]));
    await page.context().close();
  }

  console.log('おぼえた（違う日の2回め・1週間後の再確認）');
  {
    const DAY = 86400000, day0 = new Date(2027, 0, 10, 10, 0).getTime();
    const page = await open('sho');
    // n日後の h時に、大 を1回テストして 記録を返す（ok = 正しく書く / false = わからない）
    const test = async (n, h, ok) => {
      await page.clock.setFixedTime(day0 + n * DAY + (h - 10) * 3600000);
      await page.goto(base + '?d=' + n + '-' + h + '#weak');
      await page.locator('#wTabs button').nth(0).click();
      await page.waitForSelector('#wGroups button');
      for (const b of await page.locator('#wGroups button[aria-pressed=true]').all()) await b.click();
      await page.locator('#wGroups button').filter({ hasText: '大' }).first().click();
      await page.click('#wTest');
      await ready(page, '#tPad', '#v-test:not([hidden])');
      let again = '';
      if (ok) await answer(page, await strokesOf(page, '大'));
      else { await page.click('#tSkip'); await page.click('#tNext'); again = await answer(page, await strokesOf(page, '大')); }
      await page.click('#tNext');
      await page.waitForSelector('#v-result:not([hidden])');
      return Object.assign({ again }, await record(page, '大'));
    };
    const sum = (r) => JSON.stringify({ status: r.status, streak: r.streak, reviewAt: r.reviewAt });
    let r = await test(0, 10, true);
    check('1回め: おぼえかけ', r.status === 'candidate', sum(r));
    r = await test(0, 23, true);
    check('同じ日の2回め: おぼえかけのまま', r.status === 'candidate' && r.streak === 2, sum(r));
    r = await test(1, 0, true);
    const due = r.reviewAt;
    check('次の日の正解: おぼえた、1週間後に再確認', r.status === 'mastered' && due === day0 + 8 * DAY - 10 * 3600000, sum(r));
    r = await test(3, 10, true);
    check('1週間たつ前の正解: 再確認の予定が のこる', r.status === 'mastered' && r.reviewAt === due, sum(r));
    r = await test(9, 10, true);
    check('1週間後の正解: 再確認に合格', r.status === 'mastered' && r.reviewAt === null && !!r.checkedAt, sum(r));
    r = await test(10, 10, false);
    check('まちがい: にがて', r.status === 'weak' && r.streak === 0, sum(r));
    check('「もういちど」の案内は、つぎの テストと べつの日', /つぎの テストで かけて、べつの ひにも/.test(r.again), r.again.slice(0, 80));
    const home = async (n) => {
      await page.clock.setFixedTime(day0 + n * DAY);
      await page.goto(base + '?h=' + n + '-' + Math.random() + '#home');
      await page.waitForFunction(() => !document.querySelector('#loadstate').textContent && document.querySelector('#hLevels').children.length);
      return page.evaluate(() => { const b = document.querySelector('#hReviewBtn'); return [document.querySelector('#hReview').textContent, document.querySelector('#hWeak').textContent, b.disabled, b.textContent].join('|'); });
    };
    let h = await home(11);
    check('ふくしゅう: 次の日は 1もん出る', /^1\|1\|false\|.*1もん/.test(h), h);
    await page.click('#hReviewBtn');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    await answer(page, await strokesOf(page, '大'));
    await page.click('#tNext');
    await page.waitForSelector('#v-result:not([hidden])');
    const note = await page.locator('#rNote').innerText();
    check('ふくしゅう: 結果で 字数と「つづきは あした」を伝える', /まだ にがての 1字は、つづきは あした/.test(note) && !note.includes('なったよ！'), note);
    r = await record(page, '大');
    h = await home(11);
    check('ふくしゅう: 正解した字は 今日の分から外れ、にがては のこる', /^0\|1\|true\|.*つづきは あした！/.test(h), h);
    // 開いたまま 日がかわる（画面に戻ったとき）
    await page.clock.setFixedTime(day0 + 12 * DAY);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    h = await page.evaluate(() => document.querySelector('#hReview').textContent + '|' + document.querySelector('#hReviewBtn').disabled);
    check('ふくしゅう: ホームを開いたまま 次の日になると 押せる', h === '1|false', h);
    h = await home(12);
    check('ふくしゅう: 次の日に また出る', /^1\|1\|false/.test(h), h);
    check('まちがいの前の日の正解は 数えない', r.status === 'weak' && r.streak === 1, sum(r));
    r = await test(12, 10, true);
    const got = await page.locator('#rNote').innerText();
    check('「おぼえた」になったことを 結果で伝える', /1字が「おぼえた」に なったよ！/.test(got) && !got.includes('あした'), got);
    check('違う日に2回つづけて正解: おぼえた', r.status === 'mastered' && r.reviewAt > 0, sum(r));
    check('おぼえた: 画面のエラーなし', !page.errors.length, page.errors.join());
    await page.context().close();
  }

  console.log('準1級のあとの候補の字・途中の練習');
  {
    const has = (page, ch) => page.evaluate((c) => window.KanjiCanvas.refPatterns.some((p) => p[0] === c), ch);
    const page = await startGrade(11, 'kanken');
    const ext = await targetChar(page);
    check('準1級のテスト: その級の字が 候補に入る', await has(page, ext), ext);
    // まちがえて、その場で常用の字の練習をしてから 次の問題へ
    await page.click('#tSkip');
    await page.click('#tPractice');
    await ready(page, '#dPad', '#v-drillrun:not([hidden])');
    await page.click('#dQuit');
    await page.waitForSelector('#v-test:not([hidden])');
    await page.click('#tNext');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    const ch2 = await targetChar(page), fb = await answer(page, await strokesOf(page, ch2));
    check(`準1級: 練習から戻った 次の問題（${ch2}）も 正解になる`, /せいかい！|正解！/.test(fb), fb.slice(0, 60));
    await page.evaluate(() => { location.hash = '#home'; });
    await page.waitForSelector('#v-home:not([hidden])');
    await page.click('#modeSw button[data-m=sho]');
    await page.evaluate(() => { location.hash = '#weak'; });
    await page.locator('#wTabs button').nth(0).click();
    for (const b of await page.locator('#wGroups button[aria-pressed=true]').all()) await b.click();
    await page.locator('#wGroups button').filter({ hasText: '五' }).first().click();
    await page.click('#wTest');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    check('準1級のあとの 小1の五: 準1級の字は 候補に入らない', !(await has(page, ext)) && !(await has(page, '丑')) && await has(page, '五'), ext);
    check('候補の字: 画面のエラーなし', !page.errors.length, page.errors.join());
    await page.context().close();
  }

  console.log('学習データの読みこみの確認');
  {
    const page = await startChar('大', 0, 'sho');
    await answer(page, await strokesOf(page, '大'));
    await page.click('#tNext');
    await page.waitForSelector('#v-result:not([hidden])');
    await page.evaluate(() => { location.hash = '#data'; });
    await page.waitForSelector('#v-data:not([hidden])');
    const asked = [];
    let yes = false;
    page.on('dialog', (d) => { asked.push(d.message()); return yes ? d.accept() : d.dismiss(); });
    const load = async (obj) => {
      await page.evaluate(() => { document.querySelector('#dataMsg').textContent = ''; });
      await page.locator('#v-data input[type=file]').setInputFiles({ name: 'k.json', mimeType: 'application/json', buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)) });
      await page.waitForFunction(() => document.querySelector('#dataMsg').textContent);
      return page.locator('#dataMsg').textContent();
    };
    const file = { app: 'kanji-tane', version: 1, exportedAt: '2026-12-01T00:00:00.000Z', kanji: [{ char: '小', grade: 1, status: 'weak', correct: 0, wrong: 1, streak: 0, history: [] }], sessions: [] };
    let msg = await load({ app: 'other' });
    check('ちがうファイル: 確認を出さずに 断る', !asked.length && /データではありません/.test(msg) && !!(await record(page, '大')), msg);
    msg = await load(file);
    check('読みこみ: 字数を出して 確認する', asked.length === 1 && /（1字）.*（1字、2026\/12\/1/.test(asked[0]), asked.join());
    check('やめる: 今の記録は そのまま', /やめました/.test(msg) && !!(await record(page, '大')) && !(await record(page, '小')), msg);
    yes = true;
    msg = await load(file);
    check('はい: ファイルの記録に 置きかわる', /読み込みました/.test(msg) && !(await record(page, '大')) && !!(await record(page, '小')), msg);
    await page.context().close();
    const fresh = await open('sho');
    let n = 0; fresh.on('dialog', (d) => { n++; d.dismiss(); });
    await fresh.goto(base + '#data');
    await fresh.locator('#v-data input[type=file]').setInputFiles({ name: 'k.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    await fresh.waitForFunction(() => /読み込みました/.test(document.querySelector('#dataMsg').textContent));
    check('記録がない端末: 確認なしで 読みこむ', n === 0, String(n));
    await fresh.context().close();
  }

  console.log('手本の届く順・となりの字・日付とフォーカス');
  {
    // 手本やデータの1つを 遅らせて、届く前に テストを始める
    const late = async (file, level) => {
      const page = await open('kanken');
      await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.setBypassServiceWorker', { bypass: true });
      let done; const gate = new Promise((r) => { done = r; });
      await page.context().route(file, async (r) => { await gate; r.continue(); });
      await page.goto(base + '?late#grade', { waitUntil: 'commit' });
      await page.click(`#gList .grade[data-g="${level}"]`);
      await page.click('#gStart');
      await page.waitForFunction((v) => (window[v] || []).length, level >= 11 ? 'POPKANJI_KVG_REFS_' + level : 'POPKANJI_KVG_REFS_MID', { timeout: 60000 });
      await page.waitForTimeout(300);
      const waiting = /準備中/.test(await page.locator('#tAnswer').innerText());
      done();
      await ready(page, '#tPad', '#v-test:not([hidden])');
      await page.waitForFunction(() => !/準備中/.test(document.querySelector('#tAnswer').textContent), null, { timeout: 60000 });
      return { page, waiting };
    };
    const counts = (page) => page.evaluate(() => {
      const used = window.KanjiCanvas.refPatterns, mid = new Set(window.POPKANJI_KVG_REFS_MID.map((p) => p[0]));
      return { kvg: used.filter((p) => p[3] === 'kvg' && mid.has(p[0])).length, mid: window.POPKANJI_KVG_REFS_MID.length, base: used.filter((p) => p[3] !== 'kvg').length };
    });
    const [a, b2] = await Promise.all([late(/kvg-refs-variants\.js/, 9), late(/ref-patterns\.js/, 11)]);
    let n = await counts(a.page);
    check('基本の手本が後から届いても 中学の手本は残る', a.waiting && n.kvg >= n.mid && n.base > 1000, JSON.stringify([a.waiting, n]));
    n = await counts(b2.page);
    check('読み取りデータが後から届いても 手本と元の手本を使う', b2.waiting && n.kvg >= n.mid && n.base > 1000, JSON.stringify([b2.waiting, n]));
    const c11 = await targetChar(b2.page), fb11 = await answer(b2.page, await strokesOf(b2.page, c11));
    check(`読み取りデータが後から届いた 準1級（${c11}）も 正解になる`, /正解！/.test(fb11), fb11.slice(0, 60));
    await a.page.context().close(); await b2.page.context().close();
  }
  {
    // 熟語で 出題の字は合っていて、となりの字だけ ちがう
    const page = await open('kanken');
    await page.goto(base + '#grade');
    if (await page.locator('#gKind button[data-kind=word]').isVisible()) await page.click('#gKind button[data-kind=word]');
    await page.goto(base + '#weak');
    await page.locator('#wTabs button').nth(0).click();
    await page.locator('#wGroups button').filter({ hasText: '大' }).first().click();
    await page.click('#wTest');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    const boxes = await page.evaluate(() => document.querySelector('#tQ').innerText);
    for (let t = 0; t < 3 && !(await page.locator('#tNext').isVisible()); t++) {
      for (const ch of ['大', '山']) { if (await page.locator('#tNext').isVisible()) break; await write(page, '#tPad', await strokesOf(page, ch)); await page.click('#tAnswer'); await page.waitForTimeout(150); }
    }
    const said = await page.locator('#tFb').innerText();
    await page.click('#tNext');
    await page.click('#tSkip');   // 「もういちど」の問題
    await page.click('#tNext');
    await page.waitForSelector('#v-result:not([hidden])');
    const note = await page.locator('#rNote').innerText();
    await page.click('#rPrint');
    await page.waitForFunction(() => /字・/.test(document.querySelector('#pNote').textContent));
    const sheet = await page.evaluate(() => [document.querySelector('#pNote').textContent, document.querySelector('#pSheets').innerHTML.includes('学')]);
    check('熟語: プリントは 書けなかった となりの字（学）にする', /^1字/.test(sheet[0]) && await page.evaluate(() => { document.querySelector('#pAnswer').click(); return document.querySelector('#pSheets').textContent.includes('学'); }), JSON.stringify(sheet));
    check('熟語: となりの字だけ ちがったときは「リストに入れていません」', /言葉の全部は書けなかった ?1問は、苦手リストに新しく入れていません/.test(note) && !/入りました/.test(note) && !(await record(page, '大')), JSON.stringify([boxes, said.slice(0, 80), note]));
    await page.context().close();
  }
  {
    const page = await open('sho');
    // 形のこわれたファイル: 記録を消す前に断る
    await page.evaluate(() => window.PopKanjiStore.save({ char: '大', grade: 1, status: 'weak', history: [] }));
    await page.goto(base + '#data');
    let asked = 0; page.on('dialog', (d) => { asked++; d.accept(); });
    const small = (o) => ({ kanji: [{ char: '小', ...o }] });
    for (const bad of [{ sessions: {} }, { kanji: [{ char: { a: 1 } }] }, { kanji: ['大', '小'] }, { kanji: [{}] }, small({ history: {} }), small({ history: ['x'] }), { sessions: [{ id: 's1', at: 1, items: {} }] }, { sessions: ['x'] }]) {
      await page.evaluate(() => { document.querySelector('#dataMsg').textContent = ''; });
      await page.locator('#dImport').setInputFiles({ name: 'k.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'kanji-tane', kanji: [{ char: '小' }], sessions: [], ...bad })) });
      await page.waitForFunction(() => document.querySelector('#dataMsg').textContent);
      const msg = await page.locator('#dataMsg').innerText();
      check('形のこわれたファイル: 断って 記録をのこす ' + JSON.stringify(bad), !asked && /データではありません/.test(msg) && !!(await record(page, '大')) && !(await record(page, '小')), msg);
    }
    await page.context().close();
  }
  {
    // 日本の朝8時の書き出し・日がかわったときの フォーカス
    const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, timezoneId: 'Asia/Tokyo' });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2027-01-09T23:00:00Z'));
    await page.goto(base + '#data');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dExport')]);
    check('書き出し: ファイル名は 端末の日付', dl.suggestedFilename() === 'kanji-tane-2027-01-10.json', dl.suggestedFilename());
    await page.goto(base + '#home');
    const row = '#hLevels [data-pg="2"]', at = () => page.evaluate(() => (document.activeElement.closest('#hLevels') ? document.activeElement.getAttribute('data-pg') : document.activeElement.tagName));
    const nextDay = async (iso) => { await page.clock.setFixedTime(new Date(iso)); await page.evaluate(() => { document.querySelector('#hLevels').dataset.old = '1'; document.querySelector('#hLevels').firstElementChild.dataset.old = '1'; document.dispatchEvent(new Event('visibilitychange')); }); return page.evaluate(() => !document.querySelector('#hLevels [data-old]')); };
    await page.locator(row).focus();
    let redrawn = await nextDay('2027-01-10T23:00:00Z');
    check('日がかわって描きなおしても 選んでいた行のまま', redrawn && await at() === '2', redrawn + ' ' + await at());
    await page.keyboard.press('Enter');
    redrawn = await nextDay('2027-01-11T23:00:00Z');
    await page.keyboard.press('Escape');
    check('育ち具合を開いたまま 日がかわっても、閉じると 元の行に戻る', redrawn && await at() === '2', redrawn + ' ' + await at());
    await context.close();
  }

  console.log('手本が 時間切れ・失敗のとき');
  {
    // 60秒の時間切れを 10秒に、10秒ごとの試しなおしを 1秒に 縮める（短すぎると、混んだ機械では 手本が届く前に 時間切れになる）
    const quick = async (mode, file, handler) => {
      const page = await open(mode, { serviceWorkers: 'block' });
      await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.setBypassServiceWorker', { bypass: true });
      await page.addInitScript(() => { const s = window.setTimeout; window.setTimeout = (f, t, ...a) => s(f, t === 60000 ? 10000 : t === 15000 || t === 10000 ? 1000 : t, ...a); });
      await page.context().route(file, handler);
      await page.goto(base + '?quick#grade', { waitUntil: 'commit' });
      return page;
    };
    const begin = async (page, g) => { await page.click(`#gList .grade[data-g="${g}"]`); await page.click('#gStart'); };
    const usable = (page) => page.waitForFunction(() => !document.querySelector('#v-test').hidden && !/準備中|じゅんびちゅう/.test(document.querySelector('#tAnswer').textContent), null, { timeout: 60000 });
    const top = (page) => page.locator('#loadstate').textContent();
    const failed = /読み込めませんでした|よみこめませんでした/;
    await Promise.all([(async () => {
      let go; const gate = new Promise((r) => { go = r; }); let asked = 0;
      const page = await quick('kanken', /kvg-refs-11\.js/, async (r) => { asked++; await gate; r.continue(); });
      await page.waitForFunction(() => !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
      await begin(page, 11);
      await page.waitForFunction(() => /読み込めませんでした/.test(document.querySelector('#netMsg').textContent), null, { timeout: 60000 });
      go();
      await page.waitForFunction(() => window.POPKANJI_KVG_REFS_11, null, { timeout: 60000 });
      await page.click('#gStart');
      await usable(page);
      const n = await page.evaluate(() => { const s = new Set(window.POPKANJI_KVG_REFS_11.map((p) => p[0])); return [window.KanjiCanvas.refPatterns.filter((p) => p[3] === 'kvg' && s.has(p[0])).length, window.POPKANJI_KVG_REFS_11.length]; });
      check('時間切れのあとに届いた 準1級の手本も 使う', n[0] >= n[1] && asked === 1, JSON.stringify([n, asked]));
      for (let i = 0; i < 3; i++) {
        const ch = await targetChar(page), fb = await answer(page, await strokesOf(page, ch));
        check(`時間切れのあと: 準1級（${ch}）が 正解になる`, /正解！/.test(fb), fb.slice(0, 60));
        if (!(await page.locator('#tNext').isVisible())) break;
        await page.click('#tNext');
      }
      await page.context().close();
    })(), (async () => {
      let ng = true;
      const page = await quick('sho', /kvg-refs\.js/, (r) => (ng ? r.abort() : r.continue()));
      await page.waitForFunction(() => /よみこめませんでした|読み込めませんでした/.test(document.querySelector('#loadstate').textContent), null, { timeout: 60000 });
      await begin(page, 1);
      await page.waitForSelector('#v-test:not([hidden])');
      const ch = await targetChar(page); let st = await strokesOf(page, ch) || [[[30, 30], [200, 200]]];
      await write(page, '#tPad', st);
      const held = await page.locator('#tAnswer').isDisabled() && /つながるまで/.test(await page.locator('#tBase:not([hidden])').textContent());
      ng = false;
      await usable(page);
      await page.click('#tClear');
      const fb = await answer(page, await strokesOf(page, ch));
      check(`基本の手本が読めない間は 待たせ、読めたら 続けられる（${ch}）`, held && /せいかい！|正解！/.test(fb) && !(await top(page)), JSON.stringify([held, fb.slice(0, 50), await top(page)]));
      await page.context().close();
    })(), (async () => {
      let ng = true;
      const page = await quick('kanken', /ref-patterns\.js/, (r) => (ng ? r.abort() : r.continue()));
      await page.waitForFunction(() => /読み込めませんでした/.test(document.querySelector('#loadstate').textContent), null, { timeout: 60000 });
      await begin(page, 9);
      await page.waitForSelector('#v-test:not([hidden])', { timeout: 60000 });
      const said = await top(page);
      check('読み取りデータが読めない: 級を始めても 知らせが残る', failed.test(said), said);
      ng = false;
      await usable(page);
      check('読み取りデータが読めたら 知らせが消えて 続けられる', !(await top(page)), await top(page));
      await page.context().close();
    })(), (async () => {
      const page = await quick('sho', /ref-patterns\.js/, () => {});   // 返事が来ないまま
      await page.waitForFunction(() => /よみこめませんでした|読み込めませんでした/.test(document.querySelector('#loadstate').textContent), null, { timeout: 60000 });
      check('返事が来ないままでも 知らせを出す', true);
      await page.context().close();
      const p2 = await quick('sho', /kvg-refs-variants\.js/, () => {});
      await p2.waitForFunction(() => window.KanjiCanvas && window.KanjiCanvas.refPatterns.length > 3000 && !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
      check('おまけの手本（variants）の返事が来なくても 始められる', true);
      await p2.context().close();
    })()]);
  }
  {
    // 熟語: 出題の字が 読み取れなかったあとの「わからない」
    const page = await open('kanken');
    await page.goto(base + '#grade');
    await page.click('#gKind button[data-kind=word]');
    await page.goto(base + '#weak');
    await page.locator('#wTabs button').nth(0).click();
    await page.locator('#wGroups button').filter({ hasText: '大' }).first().click();
    await page.click('#wTest');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    for (const [ch, sp] of [['大', true], ['学', false]]) { await write(page, '#tPad', await strokesOf(page, ch, sp)); await page.click('#tAnswer'); await page.waitForTimeout(150); }
    const fb = (await page.locator('#tFb').innerText()).replace(/\s+/g, ' ');
    await page.click('#tSkip'); await page.click('#tNext');
    await page.click('#tSkip'); await page.click('#tNext');
    await page.waitForSelector('#v-result:not([hidden])');
    const note = await page.locator('#rNote').innerText(), rec = await record(page, '大');
    check('熟語: 読み取れなかった出題の字を「わからない」→ にがてに入り、案内も合う', /間違えた ?1字は苦手リストに入りました/.test(note) && !/書けなかった/.test(note) && !!rec && rec.status === 'weak', JSON.stringify([fb.slice(0, 60), note, rec && rec.status]));
    await page.context().close();
  }

  console.log('読みなおし・案内ページ・知らせ');
  {
    // 時間切れを 1.5秒に、試しなおしを 1秒に。window.__skip で 時計を進める
    const quick = (page) => page.addInitScript(() => {
      const s = window.setTimeout, n = Date.now.bind(Date); window.__skip = 0; Date.now = () => n() + window.__skip;
      window.setTimeout = (f, t, ...a) => s(f, t === 60000 ? 4000 : t === 10000 ? 1000 : t, ...a);
    });
    const idle = (page) => page.waitForFunction(() => window.PopKanjiStore && !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
    const usable = (page) => page.waitForFunction(() => !document.querySelector('#v-test').hidden && !/準備中|じゅんびちゅう/.test(document.querySelector('#tAnswer').textContent), null, { timeout: 60000 });
    const ngMsg = (page) => page.waitForFunction(() => /読み込めませんでした/.test(document.querySelector('#netMsg').textContent), null, { timeout: 60000 });
    const html = (res) => { res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'max-age=600' }); res.end('<html>login</html>'); return true; };
    // 1. 返事が来ない手本を、3分たったら 新しく読みなおす（Service Worker が動いているとき）
    let page = await open('kanken'); await quick(page);
    await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await idle(page);
    let hits = 0, bad = true;
    fault = (url, res) => (/kvg-refs-11\.js/.test(url) ? (hits++, bad) : false);
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await ngMsg(page);
    const h1 = hits; bad = false;
    await page.evaluate(() => { window.__skip = 200000; }); await page.click('#gStart'); await usable(page);
    const c1 = await targetChar(page), f1 = await answer(page, await strokesOf(page, c1));
    check(`返事が来ない手本: 3分後に読みなおして 正解になる（${c1}）`, h1 === 1 && hits === 2 && /正解！/.test(f1), JSON.stringify([h1, hits, f1.slice(0, 40)]));
    await page.context().close();
    // 2. 手本の代わりに 案内ページ（HTML）が返ったあと
    page = await open('kanken'); await quick(page);
    await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await idle(page);
    bad = true; fault = (url, res) => (/kvg-refs-11\.js/.test(url) && bad ? html(res) : false);
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await ngMsg(page);
    const kept = await page.evaluate(async () => !!(await caches.match(document.querySelector('script[src*="kvg-refs-11"]').src)));
    bad = false; await page.click('#gStart'); await usable(page);
    check('案内ページが返ったあと: とっておかず、もう一度で 始められる', !kept, String(kept));
    await page.waitForTimeout(500);
    await page.context().setOffline(true); await page.goto(base + '#home'); await page.reload(); await idle(page);
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await usable(page);
    check('読みなおした手本は とっておき、通信がなくても使える', true);
    await page.context().close();
    // 2b. はじめての訪問で 基本の手本が 案内ページだったとき。5. 知らせは 出したまま。3. 復帰したら 消える
    const context = await browser.newContext({ viewport: { width: 375, height: 740 } });
    page = await context.newPage(); await quick(page);
    bad = true; fault = (url, res) => (/kvg-refs\.js/.test(url) && bad ? html(res) : false);
    await page.goto(base + '#grade'); await page.waitForFunction(() => /よみこめませんでした/.test(document.querySelector('#loadstate').textContent), null, { timeout: 60000 });
    await page.click('#gList .grade[data-g="1"]'); await page.click('#gStart'); await page.waitForSelector('#v-test:not([hidden])');
    let steady = true; for (let i = 0; i < 6; i++) { steady = steady && await page.locator('#tBase').isVisible(); await page.waitForTimeout(400); }
    const lay = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return [r('#tBase').bottom <= r('#tControls').top, r('#tSkip').bottom <= innerHeight, document.documentElement.scrollWidth <= innerWidth]; });
    check('読めない間の知らせ: 出したままで、ボタンに重ならない', steady && lay.every(Boolean), JSON.stringify([steady, lay]));
    bad = false; await usable(page);
    check('復帰したら 知らせが消える', await page.locator('#tBase').isHidden() && !(await page.locator('#loadstate').textContent()), '');
    fault = null;
    await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await idle(page);
    check('案内ページのあと 開き直しても 使える', true);
    // 3. 復帰のあと 漢検で 中学の手本を読んでいる間に 始めても「通信できない」と出さない
    let go; const gate = new Promise((r) => { go = r; });
    await context.route(/kvg-refs-mid/, async (r) => { await gate; r.continue(); });
    bad = true; fault = (url, res) => (/ref-patterns\.js/.test(url) && bad ? html(res) : false);
    const p2 = await context.newPage(); await quick(p2);
    await p2.route(/ref-patterns/, (r) => (bad ? r.abort() : r.continue()));
    await p2.evaluate(() => 0); await p2.goto(base + '?x=1#home');
    await p2.waitForTimeout(1500); bad = false; await idle(p2);
    await p2.click('#modeSw button[data-m=kanken]'); await p2.goto(base + '?x=1#grade'); await p2.click('#gList .grade[data-g="65"]'); await p2.click('#gStart'); await p2.waitForSelector('#v-test:not([hidden])');
    check('復帰のあと: 読みこみ中に始めても「通信できない」と出さない', await p2.locator('#tBase').isHidden() && await p2.locator('#netMsg').isHidden(), '');
    go(); fault = null; await context.close();
  }
  {
    // 6. 知らせは モードに合わせて 出しなおす・ほかの級では 出さない
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    let go; const gate = new Promise((r) => { go = r; });
    await page.context().route(/kvg-refs-11/, async (r) => { await gate; r.abort(); });
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart');
    await page.waitForFunction(() => /読み込み中/.test(document.querySelector('#loadstate').textContent));
    const during = await page.locator('#loadstate').textContent();
    await page.click('#gList .grade[data-g="65"]');
    const other = await page.locator('#loadstate').textContent();
    await page.click('#modeSw button[data-m=sho]'); go(); await page.waitForTimeout(500);
    const after = await page.evaluate(() => document.querySelector('#loadstate').textContent + (document.querySelector('#netMsg').hidden ? '' : document.querySelector('#netMsg').textContent));
    check('準1級の手本の知らせは、ほかの級や 小学生モードでは 出さない', /読み込み中/.test(during) && !other && !after, JSON.stringify([during, other, after]));
    await page.context().close();
  }
  {
    // 4. 問題のない となりの字・8. よくまちがえる字・2字とも書けなかったときの プリント
    const word = async (tab, ch) => {
      const page = await open('kanken');
      await page.goto(base + '#grade'); await page.click('#gKind button[data-kind=word]');
      await page.goto(base + '#weak'); await page.locator('#wTabs button').nth(tab).click();
      await page.locator('#wGroups button').filter({ hasText: ch }).first().click(); await page.click('#wTest');
      await ready(page, '#tPad', '#v-test:not([hidden])'); return page;
    };
    const run = async (page, chars) => {   // chars: [字, 1画多くするか]
      for (let t = 0; t < 3 && !(await page.locator('#tNext').isVisible()); t++) for (const [c, sp] of chars) {
        if (await page.locator('#tNext').isVisible()) break;
        await write(page, '#tPad', await strokesOf(page, c, sp)); await page.click('#tAnswer'); await page.waitForTimeout(150);
      }
      await page.click('#tNext'); await page.click('#tSkip'); await page.click('#tNext'); await page.waitForSelector('#v-result:not([hidden])');
      return page.locator('#rPrint').innerText();
    };
    const tabs = await (async () => { const p = await open('kanken'); await p.goto(base + '#weak'); const n = await p.locator('#wTabs button').count(); await p.context().close(); return n; })();
    await Promise.all([(async () => {
      const page = await word(tabs - 1, '嬋'), btn = await run(page, [['嬋', false], ['火', false]]);
      check('1級の嬋娟: となりの字だけ まちがえても プリントできる', /（1字）/.test(btn) && await page.locator('#rPrint').isEnabled(), btn);
      await page.context().close();
    })(), (async () => {
      const page = await word(0, '大'), btn = await run(page, [['大', true], ['学', true]]);
      check('熟語で 2字とも書けなかったら 2字とも プリントする', /（2字）/.test(btn), btn);
      await page.context().close();
    })(), (async () => {
      const page = await word(0, '大'); await run(page, [['大', false], ['山', false]]);
      await page.goto(base + '#data');
      const t = (await page.locator('#dWrong tbody').innerText()).replace(/\s+/g, ' ');
      check('よくまちがえる字: 書けなかった となりの字（学）を数え、書けた字（大）は 数えない', /学 1回/.test(t) && !/大/.test(t), t);
      await page.context().close();
    })()]);
  }

  console.log('読みなおしの間・保存の確認・横向き');
  {   // ほかのページの js にも効くので 1つだけで流す
    // 2. 空や 途中までの js は とっておかない
    const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    const page = await context.newPage();
    let first = true, bad = true;
    fault = (url, res) => {
      if (!/js\/(app|store)\.js/.test(url)) return false;
      if (first && /store/.test(url)) { first = false; return false; }
      if (/app/.test(url) && !fault.seen) { fault.seen = true; return false; }
      if (!bad) return false;
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(/app/.test(url) ? '' : '(function () {}());'); return true;
    };
    await page.goto(base); await page.waitForFunction(() => window.PopKanjiStore && !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
    await page.waitForTimeout(4000);
    const kept = await page.evaluate(async () => { for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/js\/(app|store)\.js/.test(r.url)) { const b = await (await (await caches.open(k)).match(r)).text(); if (b.length < 1000) return r.url; } return ''; });
    bad = false; await page.reload(); await page.waitForFunction(() => window.PopKanjiStore && !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    check('空の js: とっておかず、開き直すと 使えて オフラインの準備もできる', !kept, kept);
    fault = null; await context.close();
  }
  await Promise.all([(async () => {
    // 1. とてもおそい回線: 3分 → 6分 と間をのばし、同じファイルを 何本も読まない。前の分が届いたら それで始める
    // （要求の数を数えるので、とっておくための通信をする Service Worker は止める）
    const page = await open('sho', { serviceWorkers: 'block' });
    await page.addInitScript(() => { const s = window.setTimeout, n = Date.now.bind(Date); window.__skip = 0; Date.now = () => n() + window.__skip; window.setTimeout = (f, t, ...a) => s(f, t === 45000 ? 300 : t, ...a); });
    let n = 0, go; const gate = new Promise((r) => { go = r; });
    await page.context().route(/\/q\/12\.js/, async (r) => { n++; if (n === 1) { await gate; r.continue(); } });
    await page.click('#modeSw button[data-m=kanken]');
    await page.goto(base + '?slow#grade'); await page.click('#gList .grade[data-g="12"]');
    const seen = [];
    for (let i = 0; i < 9; i++) { await page.click('#gStart'); await page.waitForTimeout(500); seen.push(n); await page.evaluate(() => { window.__skip += 100000; }); }
    go(); await page.waitForFunction(() => (window.POPKANJI_QUESTIONS || {})[12], null, { timeout: 60000 }); await page.waitForTimeout(300);
    if (await page.locator('#v-test').isHidden()) await page.click('#gStart').catch(() => {});
    await page.waitForSelector('#v-test:not([hidden])', { timeout: 60000 });
    check('おそい回線: 15分で 読みなおしは3本まで、前の分が届いたら始まる', n <= 3 && seen[1] === 1 && n >= 2, seen.join());
    await page.context().close();
  })(), (async () => {
    // 3. スマホ横向きの熟語テスト: ボタンが 画面の中に収まる
    for (const [w, h] of [[844, 390], [667, 375]]) {
      const page = await open('kanken'); await page.setViewportSize({ width: w, height: h });
      await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="65"]'); await page.click('#gKind button[data-kind=word]'); await page.click('#gStart');
      await ready(page, '#tPad', '#v-test:not([hidden])'); await page.waitForTimeout(300);
      const o = await page.evaluate(() => Math.round(Math.max(...[...document.querySelectorAll('#v-test .writer button')].filter((x) => x.offsetParent).map((x) => x.getBoundingClientRect().bottom)) - innerHeight));
      check(`横向き ${w}x${h} の熟語テスト: ボタンが 画面に収まる`, o <= 0, String(o));
      await page.context().close();
    }
  })(), (async () => {
    // 4. 出題の字が 画数ちがい、となりの字が まちがい → 2字とも プリントと表に出る
    const page = await open('kanken');
    await page.goto(base + '#grade'); await page.click('#gKind button[data-kind=word]');
    await page.goto(base + '#weak'); await page.locator('#wTabs button').nth(0).click();
    await page.locator('#wGroups button').filter({ hasText: '大' }).first().click(); await page.click('#wTest');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    for (let t = 0; t < 3 && !(await page.locator('#tNext').isVisible()); t++) for (const [c, sp] of [['大', true], ['国', false]]) {
      if (await page.locator('#tNext').isVisible()) break;
      await write(page, '#tPad', await strokesOf(page, c, sp)); await page.click('#tAnswer'); await page.waitForTimeout(150);
    }
    await page.click('#tNext'); await page.click('#tSkip'); await page.click('#tNext'); await page.waitForSelector('#v-result:not([hidden])');
    const btn = await page.locator('#rPrint').innerText();
    await page.goto(base + '#data');
    const t = (await page.locator('#dWrong tbody').innerText()).replace(/\s+/g, ' ');
    check('熟語: 出題の字の画数ちがいも プリントと「よくまちがえる字」に入る', /（2字）/.test(btn) && /大 1回/.test(t) && /学 1回/.test(t), btn + ' / ' + t);
    await page.context().close();
  })(), (async () => {
    // 5. 別の級・画面へ移ったら 下の知らせを消す。6. 後から選んだ級だけを待つ
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    const gates = {}; for (const g of [11, 12]) gates[g] = new Promise((r) => { gates['go' + g] = r; });
    await page.context().route(/kvg-refs-1[12]\.js/, async (r) => { const g = /1([12])\.js/.exec(r.request().url())[1]; await gates['1' + g]; r.continue(); });
    await page.goto(base + '#grade');
    const wait = () => page.waitForFunction(() => /読み込み中/.test(document.querySelector('#netMsg').textContent) && /手本/.test(document.querySelector('#loadstate').textContent));
    await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await wait();
    await page.click('#gList .grade[data-g="12"]');
    const gone = await page.locator('#netMsg').isHidden();
    await page.click('#gStart'); await wait();
    gates.go11(); await page.waitForFunction(() => window.POPKANJI_KVG_REFS_11, null, { timeout: 60000 }); await page.waitForTimeout(500);
    const still = await page.evaluate(() => [!!document.querySelector('#gStart').dataset.wait, document.querySelector('#netMsg').hidden, document.querySelector('#v-test').hidden]);
    gates.go12(); await page.waitForSelector('#v-test:not([hidden])', { timeout: 60000 });
    check('別の級を選んだら 知らせが消え、後から選んだ級だけを待つ', gone && still.join() === 'true,false,true', JSON.stringify([gone, still]));
    await page.context().close();
  })(), (async () => {
    // 7. 書いている途中で 枠の大きさが変わっても 線が折れない
    const page = await open('sho');
    await page.goto(base + '#grade'); await page.click('#gStart'); await ready(page, '#tPad', '#v-test:not([hidden])');
    const b = await page.locator('#tPad canvas').boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.5);
    await page.evaluate(() => { document.querySelector('#tPad').style.width = '300px'; }); await page.waitForTimeout(300);
    const c = await page.locator('#tPad canvas').boundingBox();
    await page.mouse.move(c.x + c.width / 2, c.y + c.height * 0.8); await page.mouse.up();
    const bend = await page.evaluate(() => { const cv = document.querySelector('#tPad canvas'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let lo = 1e9, hi = -1; for (let y = 0; y < cv.height; y += 3) for (let x = 0; x < cv.width; x++) { const i = (y * cv.width + x) * 4; if (d[i + 3] > 200 && d[i] + d[i + 1] + d[i + 2] < 250) { lo = Math.min(lo, x); hi = Math.max(hi, x); } } return [lo, hi, cv.width]; });
    check('書いている途中で 枠が小さくなっても 線が折れない', c.width < b.width * 0.8 && bend[1] > 0 && bend[1] - bend[0] < bend[2] * 0.08, [b.width, c.width].concat(bend).join());
    await page.context().close();
  })()]);

  console.log('画数がちがうとき');
  {
    const page = await startChar('大', 0, 'sho');   // 0 = 小1のタブ
    const extra = await strokesOf(page, '大', true);
    const top = await page.evaluate((st) => window.PopKanjiRecognizer.recognize(st, { width: 256, height: 256 }, 10)[0].char, extra);
    check('前提: 4画に分けた 大 も、読み取りの1位は 大', top === '大', top);
    for (let i = 1; i <= 2; i++) {
      const fb = await answer(page, extra);
      check(`テスト ${i}回目: 正解にせず、画数を伝えて書き直し`, fb.includes('3かくで かこう') && !fb.includes('せいかい'), fb.slice(0, 60));
    }
    const fb = await answer(page, extra);
    check('テスト 3回目: 直らなければ不正解', fb.includes('かくすうが あわなかった') && fb.includes('にがてに いれて'), fb.slice(0, 80));
    await page.click('#tNext');
    const rec = await record(page, '大');
    check('直らなかった字は「にがて」に入る', rec && rec.status === 'weak', JSON.stringify(rec));
    await page.context().close();
  }
  {
    const page = await startChar('大', 0, 'sho');
    await answer(page, await strokesOf(page, '大', true));
    const fb = await answer(page, await strokesOf(page, '大'));
    check('書き直して画数が合えば正解', fb.includes('せいかい'), fb.slice(0, 60));
    await page.click('#tNext');
    const rec = await record(page, '大');
    check('書き直して合えば「にがて」に入れない', rec && rec.status !== 'weak', JSON.stringify(rec));
    await page.context().close();
  }
  {
    const page = await open('sho');
    await page.goto(base + '#drill');
    await page.locator('#v-drill .grade').first().click();
    await page.click('#dStart');
    await ready(page, '#dPad', '#v-drillrun:not([hidden])');
    const ch = await page.locator('#dModel .bigch').first().textContent();
    const st = ch && await strokesOf(page, Array.from(ch)[0], true);
    if (!st) check('練習: 出題の字を読み取る', false, String(ch));
    else {
      await write(page, '#dPad', st);
      await page.click('#dCheck');
      const msg = await page.locator('#dMsg').innerText();
      check('練習: 画数がちがえば「よく書けた」にしない', /かくで/.test(msg), msg);
    }
    await page.context().close();
  }
  {
    const page = await open('kanken');
    await page.goto(base + '#grade');
    await page.click('#gList .grade[data-g="65"]');
    await page.click('#gKind button[data-kind=word]');
    await page.click('#gStart');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    const n = await page.evaluate(() => (document.querySelector('#tLabel').textContent.match(/（(\d)字）/) || [])[1]);
    check('熟語テスト: 2字以上の問題が出る', +n >= 2, String(n));
    check('熟語テスト: 画面のエラーなし', !page.errors.length, page.errors.join());
    await page.context().close();
  }

  console.log('待っているあいだに 移ったとき・横向きの読みの問題');
  await Promise.all([(async () => {
    // 準1級の手本を待つあいだに 4級で始める → 準1級が届いたあと、知らせが残らない（練習も同じ）
    for (const v of ['grade', 'drill']) {
      const page = await open('kanken'), list = v === 'grade' ? '#gList' : '#dList', start = v === 'grade' ? '#gStart' : '#dStart', run = v === 'grade' ? '#v-test' : '#v-drillrun';
      await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
      let go; const gate = new Promise((r) => { go = r; });
      await page.context().route(/kvg-refs-11\.js/, async (r) => { await gate; r.continue(); });
      await page.goto(base + '#' + v); await page.click(list + ' .grade[data-g="11"]'); await page.click(start);
      await page.waitForFunction(() => /手本/.test(document.querySelector('#loadstate').textContent));
      await page.click(list + ' .grade[data-g="7"]'); await page.click(start); await page.waitForSelector(run + ':not([hidden])', { timeout: 60000 });
      go(); await page.waitForFunction(() => window.POPKANJI_KVG_REFS_11, null, { timeout: 60000 }); await page.waitForTimeout(500);
      const kept = await page.locator(run).isVisible();
      await page.goto(base + '#' + v); await page.click(list + ' .grade[data-g="11"]'); await page.waitForTimeout(200);
      const s = await page.evaluate(() => document.querySelector('#loadstate').textContent);
      check(`${v}: ほかの級で始めたあと 手本が届いても、知らせが残らない`, kept && !s, JSON.stringify([kept, s]));
      await page.context().close();
    }
  })(), (async () => {
    // 1級の問題データを待つあいだに 準1級で 手本を待つ → テストの後「もう一度テスト」が押せる
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    await page.goto(base + '#quiz'); await page.click('#qList .grade[data-g="11"]'); await page.click('#qStart'); await page.waitForSelector('#v-quizrun:not([hidden])', { timeout: 60000 });
    await page.click('#qQuit');
    const go = {}, gate = {}; for (const k of ['q', 'r']) gate[k] = new Promise((r) => { go[k] = r; });
    await page.context().route(/q\/12\.js/, async (r) => { await gate.q; r.continue(); });
    await page.context().route(/kvg-refs-11\.js/, async (r) => { await gate.r; r.continue(); });
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="12"]'); await page.click('#gStart'); await page.waitForTimeout(300);
    await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await page.waitForTimeout(300);
    go.r(); await page.waitForSelector('#v-test:not([hidden])', { timeout: 60000 }); go.q(); await page.waitForTimeout(500);
    await page.click('#tSkip'); await page.click('#tNext'); await page.click('#tQuit'); await page.click('#tQuit').catch(() => {});
    await page.waitForSelector('#v-result:not([hidden])');
    check('続けて別の級を選んだあとも「もう一度テスト」が押せる', !(await page.locator('#rAgain').isDisabled()) && !(await page.locator('#rAgain[data-wait]').count()), 'disabled');
    await page.context().close();
  })(), (async () => {
    // 読みの問題: 級を変えたら 知らせが消え、勝手に始まらない
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    let go; const gate = new Promise((r) => { go = r; });
    await page.context().route(/q\/11\.js/, async (r) => { await gate; r.continue(); });
    await page.goto(base + '#quiz'); await page.click('#qList .grade[data-g="11"]'); await page.click('#qStart');
    await page.waitForFunction(() => !document.querySelector('#netMsg').hidden);
    await page.click('#qList .grade[data-g="7"]');
    const gone = await page.locator('#netMsg').isHidden();
    go(); await page.waitForFunction(() => (window.POPKANJI_QUESTIONS || {})[11], null, { timeout: 60000 }); await page.waitForTimeout(500);
    check('読みの問題: 級を変えたら 知らせが消え、勝手に始まらない', gone && await page.locator('#v-quizrun').isHidden(), String(gone));
    await page.context().close();
  })(), (async () => {
    // 練習を待つあいだに 次の問題へ → 勝手に練習へ移らない。1字／熟語の切りかえでも ボタンがもどる
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    let go; const gate = new Promise((r) => { go = r; });
    await page.context().route(/kvg-refs-11\.js/, async (r) => { await gate; r.continue(); });
    await page.goto(base + '#grade'); await page.click('#gKind button[data-kind=single]'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart');
    await page.waitForFunction(() => document.querySelector('#gStart').dataset.wait && !document.querySelector('#netMsg').hidden);
    await page.click('#gKind button[data-kind=word]');
    const s = await page.evaluate(() => [!!document.querySelector('#gStart').dataset.wait, document.querySelector('#netMsg').hidden]);
    check('1字／熟語を切りかえたら 知らせが消え、始めるボタンが押せる', s.join() === 'false,true', s.join());
    go(); await page.context().close();
  })(), (async () => {
    const page = await open('kanken', { serviceWorkers: 'block' });
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    let go, n = 0; const gate = new Promise((r) => { go = r; });
    // 4級の熟語で、となりの字の級の問題データが まだ無いものを探す
    await page.goto(base + '#grade'); await page.click('#gKind button[data-kind=word]'); await page.click('#gList .grade[data-g="7"]'); await page.click('#gStart'); await ready(page, '#tPad', '#v-test:not([hidden])');
    await page.context().route(/q\/\d+\.js/, async (r) => { n++; await gate; r.continue(); });
    let hit = false;
    for (let i = 0; i < 9 && !hit; i++) {
      await page.click('#tSkip');
      if (await page.locator('#tPractice').count()) { await page.click('#tPractice'); await page.waitForTimeout(150); hit = n > 0; }
      if (!hit && await page.locator('#v-drillrun').isVisible()) { await page.click('#dQuit'); await page.waitForSelector('#v-test:not([hidden])'); }
      if (!await page.locator('#tNext').isVisible()) break;
      await page.click('#tNext');
    }
    const num = await page.locator('#tNum').innerText(); go(); await page.waitForTimeout(1500);
    check('練習を待つあいだに 次の問題へ進んだら、勝手に練習へ移らない', hit && await page.locator('#v-test').isVisible() && await page.locator('#tNum').innerText() === num, JSON.stringify([hit, n, num]));
    await page.context().close();
  })(), (async () => {
    for (const [w, h] of [[844, 390], [667, 375], [568, 320]]) {
      const page = await open('sho'); await page.setViewportSize({ width: w, height: h });
      await page.goto(base + '#quiz'); await page.click('#qStart'); await page.waitForSelector('#v-quizrun:not([hidden])', { timeout: 60000 });
      const bottom = (sel) => page.evaluate((q) => Math.round(Math.max(...[...document.querySelectorAll(q)].map((x) => x.getBoundingClientRect().bottom)) - innerHeight), sel);
      const a = await bottom('#qChoices .choice'); let b = null;
      for (let i = 0; i < 9 && b === null; i++) { await page.click('#qChoices .choice >> nth=0'); if (await page.locator('.choice.bad').count()) b = await bottom('#qNext'); else await page.waitForTimeout(1100); }
      check(`横向き ${w}x${h} の読みの問題: 選択肢と「つぎへ」が 画面に収まる`, a <= 0 && b !== null && b <= 0, a + ',' + b);
      await page.context().close();
    }
  })()]);

  console.log('使った級は オフラインでも');
  {   // はじめて開いて、Service Worker が動きだす前に使った級も とっておく
    const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
    const page = await context.newPage();
    let go; const gate = new Promise((r) => { go = r; });
    fault = (url, res) => { if (!/^\/sw\.js/.test(url)) return false; gate.then(() => { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(fs.readFileSync(path.join(site, 'sw.js'))); }); return true; };
    await page.goto(base); await page.click('#modeSw button[data-m=kanken]');
    const use = async (g) => { await page.goto(base + '#grade'); await page.click(`#gList .grade[data-g="${g}"]`); await page.click('#gStart'); await ready(page, '#tPad', '#v-test:not([hidden])'); await page.click('#tQuit'); await page.click('#tQuit').catch(() => {}); };
    const kepts = (p) => p.evaluate(async () => { let u = ''; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) u += k + ' ' + r.url + '\n'; return u; });
    const until = async (p, test) => { for (let i = 0; i < 40; i++) { if (test(await kepts(p))) return true; await p.waitForTimeout(250); } return false; };
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
    await use(11); go();
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
    const kept = await until(page, (u) => /q\/11\.js/.test(u) && /kvg-refs-11\.js/.test(u)); fault = null;
    await context.setOffline(true);
    fault = (url, res) => { res.destroy(); return true; };
    await page.reload(); await page.waitForFunction(() => window.PopKanjiStore && !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
    const off = await use(11).then(() => true, (e) => String(e).slice(0, 120));
    check('はじめて開いてすぐ使った級も、オフラインで始められる', kept && off === true, kept + ' ' + off);
    fault = null; await context.setOffline(false);
    // 新しい版に入れかわる間に 読んだものも 消さない
    const page2 = await context.newPage(); await page2.goto(base); 
    const moved = await page2.evaluate(async () => {
      const v = document.querySelector('script[src*="app.js"]').src.split('?v=')[1], now = await caches.open('kt-run-' + v), old = await caches.open('kt-run-old');
      const u = new URL('q/11.js?v=' + v, location.href).href; await old.put(u, await now.match(u) || await fetch(u)); await old.put(new URL('q/12.js?v=old', location.href).href, new Response('x', { headers: { 'Content-Type': 'text/javascript' } }));
      await new Promise((r) => setTimeout(r, 500));   // Service Worker が とっておき終わるのを待ってから消す
      await now.delete(u);
      const s = new URL('js/pad.js?v=' + v, location.href).href; await old.put(s, await fetch(s));
      const reg = await navigator.serviceWorker.ready; await reg.unregister(); return u;
    });
    await page.close(); await page2.close(); const page3 = await context.newPage(); await page3.goto(base);
    const ok = await until(page3, (u) => u.includes('kt-run-') && !u.includes('kt-run-old') && u.includes(moved) && !/=old$/m.test(u));
    check('更新で 古い保存を消すとき、この版で読んだ級は 新しい保存に移す', ok, String(ok));
    // 更新で移すとき、本体のファイルを 二重に入れない
    const page4 = await context.newPage(); await page4.goto(base);
    const list = (await kepts(page4)).trim().split('\n').map((x) => x.split(' ')[1]), twice = list.filter((x, i) => list.indexOf(x) !== i);
    check('更新のあと、同じファイルを 二重に とっておかない', !twice.length && list.length > 20, twice.length + ' / ' + list.length);
    await context.close();
    // Service Worker が動きだす前に級を使って すぐ閉じても、次に開いたときに とっておく
    const c2 = await browser.newContext({ viewport: { width: 1000, height: 900 } }); let p = await c2.newPage(), hold = true;
    fault = (url, res) => { if (!hold || !/^\/sw\.js/.test(url)) return false; res.writeHead(503); res.end(); return true; };
    await p.goto(base); await p.click('#modeSw button[data-m=kanken]'); await p.waitForFunction(() => !document.querySelector('#loadstate').textContent, null, { timeout: 60000 });
    await p.goto(base + '#grade'); await p.click('#gList .grade[data-g="11"]'); await p.click('#gStart'); await p.waitForSelector('#v-test:not([hidden])', { timeout: 60000 });
    const n0 = await kepts(p); await p.close(); hold = false; p = await c2.newPage(); await p.goto(base);
    check('級を使って すぐ閉じても、次に開いたときに とっておく', !/kvg-refs-11/.test(n0) && await until(p, (u) => /q\/11\.js/.test(u) && /kvg-refs-11\.js/.test(u)), n0.slice(0, 80));
    fault = null; await c2.close();
  }

  console.log('待ちが残っていても ボタンは押せる');
  await Promise.all([(async () => {
    // 準1級の手本を待ったまま 4級のテスト → 結果とホームのボタンが押せて、あとで届いても 押せなくならない
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    const usable = (id) => page.evaluate((q) => { const b = document.querySelector(q); return !b.disabled && !b.dataset.wait; }, id);
    await page.goto(base + '#grade'); await page.click('#gKind button[data-kind=single]'); await page.click('#gList .grade[data-g="7"]'); await page.click('#gStart'); await page.waitForSelector('#v-test:not([hidden])', { timeout: 60000 });
    await page.click('#tQuit'); await page.click('#tQuit').catch(() => {}); await page.goto(base + '#home');
    let go; const gate = new Promise((r) => { go = r; });
    await page.context().route(/kvg-refs-11\.js/, async (r) => { await gate; r.continue(); });
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await page.waitForFunction(() => /手本/.test(document.querySelector('#loadstate').textContent));
    await page.click('#gList .grade[data-g="7"]'); await page.click('#gStart'); await page.waitForSelector('#v-test:not([hidden])');
    await page.click('#tSkip'); await page.click('#tNext'); await page.click('#tQuit'); await page.click('#tQuit').catch(() => {}); await page.waitForSelector('#v-result:not([hidden])');
    check('ほかの級を待ったまま: 「もう一度テスト」が押せる', await usable('#rAgain'), '押せない');
    await page.goto(base + '#home'); await page.waitForTimeout(200);
    const a = await usable('#hReviewBtn'); go(); await page.waitForFunction(() => window.POPKANJI_KVG_REFS_11, null, { timeout: 60000 }); await page.waitForTimeout(400);
    check('あとで手本が届いても「苦手を復習する」が押せる', a && await usable('#hReviewBtn') && await page.locator('#v-home').isVisible(), String(a));
    await page.context().close();
  })(), (async () => {
    // 準1級を待ったまま 苦手リストで字を選ぶ → 届いても テストのボタンが押せる
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    await page.goto(base + '#weak');
    let go; const gate = new Promise((r) => { go = r; });
    await page.context().route(/kvg-refs-11\.js/, async (r) => { await gate; r.continue(); });
    await page.goto(base + '#grade'); await page.click('#gList .grade[data-g="11"]'); await page.click('#gStart'); await page.waitForFunction(() => /手本/.test(document.querySelector('#loadstate').textContent));
    await page.goto(base + '#weak'); await page.locator('#wGroups .chipk').first().click();
    go(); await page.waitForFunction(() => window.POPKANJI_KVG_REFS_11, null, { timeout: 60000 }); await page.waitForTimeout(400);
    check('待ったまま 苦手リストで字を選んでも、テストのボタンが押せる', await page.evaluate(() => { const b = document.querySelector('#wTest'); return !b.disabled && !b.dataset.wait; }), '押せない');
    await page.context().close();
  })(), (async () => {
    // 読みの結果から 練習を待つあいだに ほかを見て戻る → 結果の画面のまま
    const page = await open('kanken');
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    await page.context().route(/kvg-refs-11\.js/, () => {});
    await page.goto(base + '#quiz'); await page.click('#qList .grade[data-g="11"]'); await page.click('#qStart'); await page.waitForSelector('#v-quizrun:not([hidden])', { timeout: 60000 });
    for (let i = 0; i < 9; i++) { await page.click('#qChoices .choice >> nth=0'); const bad = await page.locator('.choice.bad').count(); if (bad) { await page.click('#qNext'); break; } await page.waitForTimeout(1100); }
    await page.click('#qQuit'); await page.click('#qdPractice'); await page.waitForTimeout(300);
    const w = await page.evaluate(() => document.querySelector('#qdPractice').dataset.wait);
    await page.evaluate(() => { location.hash = 'about'; }); await page.waitForTimeout(200); await page.goBack(); await page.waitForTimeout(300);
    check('読みの結果: 練習を待つあいだに ほかを見て戻っても、結果が残る', w === '1' && await page.locator('#v-quizdone').isVisible(), w + ' ' + page.url());
    await page.context().close();
  })(), (async () => {
    // 小さいスマホ（縦）: まちがえたあとの「つぎへ」が いつも画面の中
    const page = await open('kanken'); await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(base + '#quiz'); await page.click('#qList .grade[data-g="7"]'); await page.click('#qStart'); await page.waitForSelector('#v-quizrun:not([hidden])', { timeout: 60000 });
    let worst = -999;
    for (let i = 0; i < 10; i++) { await page.click('#qChoices .choice >> nth=0'); if (await page.locator('.choice.bad').count()) { worst = Math.max(worst, await page.evaluate(() => Math.round(document.querySelector('#qNext').getBoundingClientRect().bottom - innerHeight))); if (i < 9) await page.click('#qNext'); } else await page.waitForTimeout(1100); }
    check('縦 320x640 の読みの問題:「次へ」が 画面に収まる', worst > -999 && worst <= 0, String(worst));
    await page.context().close();
  })()]);

  console.log('横向きの判定の見え方');
  // スマホの横向き（Safari のバーが出て さらに低いときも）: 「せいかい！」などの判定が 画面の下に かくれない
  await Promise.all([[844, 390], [844, 340], [667, 375], [667, 331], [568, 320]].map(async ([w, h]) => {
    const seen = (page) => page.evaluate(() => { const r = (document.querySelector('#tFb .ans') || document.querySelector('#tFb .verdict')).getBoundingClientRect(), v = document.querySelector('#tFb .verdict').getBoundingClientRect(); return [Math.round(Math.max(r.bottom, v.bottom) - innerHeight), Math.round(Math.min(r.top, v.top)), scrollY]; });
    const res = {};
    for (const mode of ['sho', 'kanken']) {
      const page = await open(mode); await page.setViewportSize({ width: w, height: h });
      await page.goto(base + '#grade');
      if (mode === 'kanken') { await page.click('#gKind button[data-kind=word]'); await page.click('#gList .grade[data-g="7"]'); }
      await page.click('#gStart'); await ready(page, '#tPad', '#v-test:not([hidden])');
      const put = (k, v) => { if (!res[k] || v[0] > res[k][0]) res[k] = v; };
      if (mode === 'sho') {
        for (let i = 0; i < 4; i++) {   // 正解
          const st = await strokesOf(page, await targetChar(page));
          if (i === 0 && st.length > 1) { await write(page, '#tPad', st.slice(1)); await page.click('#tAnswer'); await page.waitForTimeout(150); if (await page.locator('#tFb .fb.retry').count()) put('書き直し', await seen(page)); await page.click('#tClear').catch(() => {}); }
          await write(page, '#tPad', st); await page.click('#tAnswer'); await page.waitForSelector('#tFb .fb.correct', { timeout: 5000 }).catch(() => {});
          if (await page.locator('#tFb .fb.correct').count()) put('正解', await seen(page));
          await page.click('#tNext');
        }
      }
      for (let i = 0; i < 5; i++) { await page.click('#tSkip'); put(mode + ' わからない', await seen(page)); await page.click('#tNext'); }
      await page.context().close();
    }
    const ks = Object.keys(res);
    check(`横向き ${w}x${h}: 判定が 画面の中に見える`, res['正解'] && ks.length >= 3 && ks.every((k) => res[k][0] <= 0 && res[k][1] >= 0), JSON.stringify(res));
  }));

  console.log('小さい横向き: 丸印・スクロール・書き直し');
  await Promise.all([[568, 320], [568, 270], [667, 331], [844, 340]].map(async ([w, h]) => {
    const page = await open('kanken'); await page.setViewportSize({ width: w, height: h });
    await page.goto(base + '#grade'); await page.click('#gKind button[data-kind=word]'); await page.click('#gList .grade[data-g="7"]'); await page.click('#gStart'); await ready(page, '#tPad', '#v-test:not([hidden])');
    const box = (sel) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom - innerHeight)]; }, sel);
    const bad = [];
    for (let i = 0; i < 8; i++) {   // いちばん下まで動かしてから「わからない」
      await page.evaluate(() => window.scrollTo(0, 9999)); await page.waitForTimeout(60);
      await page.evaluate(() => document.querySelector('#tSkip').click()); await page.waitForTimeout(120);
      const v = await box('#tFb .verdict'); if (v[0] < 0 || v[1] > 0) bad.push(v.join());
      if (i < 7) await page.click('#tNext');
    }
    check(`横向き ${w}x${h}: 下へ動かしてから「分からない」を押しても 判定が見える`, !bad.length, bad.join(' / '));
    const st = await page.evaluate(() => { const s = document.querySelector('#tStamp'); s.innerHTML = '<span class="mark">◎</span><span class="word">よく かけたね！</span>'; const p = document.querySelector('#tPad').getBoundingClientRect(); return [...s.children].map((e) => { const r = e.getBoundingClientRect(); return Math.round(Math.max(p.top - r.top, r.bottom - p.bottom, p.left - r.left, r.right - p.right)); }); });
    check(`横向き ${w}x${h}: 丸印と「よく かけたね！」が 枠に収まる`, st.every((x) => x <= 0), st.join());
    await page.click('#tNext');
    // 熟語の書き直し: 知らせは出るが、問題文と入れかわらない
    for (let k = 0; k < 5 && !(await page.locator('#tFb .fb.retry').count()); k++) { const b = await page.locator('#tPad canvas').boundingBox(); await page.mouse.move(b.x + 30, b.y + 40); await page.mouse.down(); await page.mouse.move(b.x + 90, b.y + 90); await page.mouse.up(); await page.click('#tAnswer'); await page.waitForTimeout(150); }
    const r = await page.evaluate(() => { const f = document.querySelector('#tFb .fb.retry'); return f && [document.querySelector('#tFb').getBoundingClientRect().top > document.querySelector('#tQ').getBoundingClientRect().top, Math.round(document.querySelector('#tFb .verdict').getBoundingClientRect().bottom - innerHeight), Math.round(document.querySelector('#tQ .blank.cur, #tQ .blank').getBoundingClientRect().top)]; });
    check(`横向き ${w}x${h}: 書き直しの知らせが見え、問題文と 入れかわらない`, r && r[0] && r[1] <= 0 && r[2] >= 0, JSON.stringify(r));
    await page.context().close();
  }));

  console.log('せまい画面: 長い言葉・長い文が はみ出さない');
  for (const w of [320, 360]) {
    const over = (page, sel, wrap) => page.evaluate(([s, c]) => Math.round(Math.max(...[...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect().right - e.closest(c).getBoundingClientRect().right))), [sel, wrap]);
    const start = async (ch, button) => {
      const page = await open('kanken', { viewport: { width: w, height: 760 } });
      await page.goto(base + '#weak');
      const hit = page.locator('#wGroups button').filter({ hasText: ch });
      for (let i = 0; i < await page.locator('#wTabs button').count(); i++) { await page.locator('#wTabs button').nth(i).click(); if (await hit.count()) break; }
      await hit.first().click(); await page.click(button);
      return page;
    };
    let page = await start('販', '#wTest');   // 自動販売機（じどうはんばいき）
    await ready(page, '#tPad', '#v-test:not([hidden])');
    await page.click('#tSkip'); await page.click('#tPractice');
    await ready(page, '#dPad', '#v-drillrun:not([hidden])');
    const d = await over(page, '#dInfo .w', '.card');
    check(`幅${w}: 練習の「自動販売機」が カードに収まる`, d <= 0 && !page.errors.length, d + page.errors.join());
    await page.context().close();
    page = await start('壱', '#wTest');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    const q = await over(page, '#tQ .qc', '.qcard');
    for (let i = 0; i < 2; i++) { await page.click('#tSkip'); await page.click('#tNext'); }   // 分からない字は もう一度 出る
    await page.waitForSelector('#rList .ritem');
    const r = await over(page, '#rList .ritem .qc', '.ritem');
    const head = await page.evaluate(() => [...document.querySelectorAll('#rList .ritem .qw')].filter((q) => { const c = [...q.querySelectorAll('.qc')]; return c.some((e, i) => i && /^[」』）。]/.test(e.querySelector('.qk').textContent) && e.getBoundingClientRect().left < c[i - 1].getBoundingClientRect().left); }).length);
    check(`幅${w}: 閉じかっこが 行の頭に来ない`, head === 0, head);
    check(`幅${w}: 長い問題文が テストと 結果の枠に収まる`, q <= 0 && r <= 0 && !page.errors.length, [q, r].join() + page.errors.join());
    await page.context().close();
  }

  console.log('似た字: 小学生モードの 中学の字と、読みの選択肢');
  await Promise.all([(async () => {
    // 目の問題に 巨を書いても 正解にならない。漢検モードで 中学の手本を読んだら、似た字の手本は そちらを使う（二重にしない）
    const v = (...p) => { const o = []; for (let i = 1; i < p.length; i++) for (let k = i > 1 ? 1 : 0; k <= 12; k++) o.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k / 12, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k / 12]); return o; };
    const kyo = [v([24, 14], [24, 94]), v([24, 16], [86, 14]), v([25, 36], [76, 35], [75, 68]), v([25, 70], [75, 69]), v([24, 93], [88, 92])];
    const me = [v([32, 14], [32, 94]), v([32, 16], [76, 15], [76, 94]), v([33, 40], [75, 39]), v([33, 64], [75, 63]), v([33, 90], [75, 89])];
    const page = await startChar('目', 0, 'sho');
    const fb = await answer(page, kyo);
    check('小学生モード: 目の問題に 巨を書くと 「ざんねん」になる', /ざんねん|残念/.test(fb) && /ちがう かんじ|違う 漢字/.test(fb), fb.slice(0, 80));
    const kinds = () => page.evaluate(() => window.KanjiCanvas.refPatterns.filter((p) => p[3] === 'kvg' && p[0] === '巨').length);
    const n0 = await kinds();
    await page.context().close();
    const p2 = await startChar('目', 0, 'sho'), fb2 = await answer(p2, me);
    check('小学生モード: 目を書くと 正解になる', /せいかい|正解/.test(fb2), fb2.slice(0, 80));
    await p2.goto(base); await p2.click('#modeSw button[data-m=kanken]');
    await p2.waitForFunction(() => window.POPKANJI_KVG_REFS_MID && !document.querySelector('#loadstate').textContent, null, { timeout: 60000 }); await p2.waitForTimeout(300);
    const n1 = await p2.evaluate(() => window.KanjiCanvas.refPatterns.filter((p) => p[3] === 'kvg' && p[0] === '巨').length);
    check('似た字の手本は 漢検モードで 二重にならない', n0 === 5 && n1 === 5 && !p2.errors.length, [n0, n1] + p2.errors.join());
    await p2.context().close();
  })(), ...[
    // 読みの問題: 選択肢に、もう一つの正しい読みが 混ざらない
    ['柁', 'かじ', 'だ', 11, { 柁: 'かじ', 楕: 'だ', 鎗: 'やり', 馴: 'じゅん', 禎: 'てい' }, '問題データにある読み（音読みは カタカナ）'],
    ['家', 'いえ', 'うち', 2, { 家: 'いえ', 内: 'うち', 池: 'いけ', 星: 'ほし', 船: 'ふね', 谷: 'たに' }, '辞書にだけある読み']
  ].map(async ([ch, right, also, level, keep, name]) => {
    const page = await open('kanken', { serviceWorkers: 'block' });   // とっておいたファイルではなく、下で差しかえた問題を使う
    await page.addInitScript(() => { for (let n = 7 * +(new URLSearchParams(location.search).get('k') || 0); n > 0; n--) Math.random(); });   // 回ごとに 出題の順を変える
    await page.waitForFunction(() => !document.querySelector('#loadstate').textContent);
    let pool = 0;
    await page.context().route(new RegExp('q/' + level + '\\.js'), async (r) => {
      const res = await r.fetch(), s = await res.text(), i = s.indexOf('{"grade"'), d = JSON.parse(s.slice(i).trim().replace(/;$/, ''));
      d.questions = d.questions.filter((q) => q.tokens.some((t) => t.b !== undefined && keep[t.b] === t.r));
      pool = new Set(d.questions.map((q) => q.tokens.find((t) => t.b !== undefined).r)).size;
      await r.fulfill({ response: res, body: s.slice(0, i) + JSON.stringify(d) + ';' });
    });
    if (level < 7) await page.click('#modeSw button[data-m=sho]');
    let seen = 0, bad = 0;
    for (let k = 0; k < 6; k++) {
      await page.goto(base + '?k=' + k + '#quiz'); await page.click(`#qList .grade[data-g="${level}"]`); await page.click('#qStart'); await page.waitForSelector('#v-quizrun:not([hidden])', { timeout: 60000 });
      for (let i = 0; i < 6 && await page.locator('#v-quizrun').isVisible(); i++) {
        const [q, c] = await page.evaluate(() => [document.querySelector('#v-quizrun').textContent, [...document.querySelectorAll('#qChoices .choice')].map((b) => b.textContent.trim())]);
        if (c.includes(right) && q.includes(ch)) { seen++; if (c.includes(also)) bad++; break; }
        await page.click('#qChoices .choice >> nth=0');
        if (await page.locator('.choice.bad').count()) await page.click('#qNext'); else await page.waitForTimeout(1100);
      }
    }
    const errs = page.errors.filter((e) => !/reading 'waiting'/.test(e));   // Service Worker を 止めたときだけ出る
    check(`読みの問題: 「${ch}」の ほかの正しい読み「${also}」が 選択肢に混ざらない（${name}）`, seen >= 4 && pool >= 5 && !bad && !errs.length, [seen, bad, pool] + errs.join());
    await page.context().close();
  })]);

  console.log('同じ文に合う ほかの字（新旧の字など）を書いたとき');
  await Promise.all([['讀', '読', false, 2], ['讀', '読', false, 1], ['學', '学', true, 2], ['學', '学', true, 1]].map(async ([ch, alt, word, times]) => {
    // その字でも 合うので まちがいに しない。1回めは 書き直し、2回めは 答えを見せて 記録に入れない
    const page = await open('kanken', { serviceWorkers: 'block' });
    // 1級の問題を その字だけにする
    await page.context().route(/js\/grades\.js/, async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: await res.text() + ';window.POPKANJI_QCHARS["12"]="' + ch + '";' }); });
    await page.goto(base + '?alt#grade'); if (word) await page.click('#gKind button[data-kind=word]');
    await page.click('#gList .grade[data-g="12"]'); await page.click('#gStart');
    await ready(page, '#tPad', '#v-test:not([hidden])');
    const name = `${word ? '熟語' : '1字'}: 「${ch}」の問題に「${alt}」`;
    const put = async (c) => { if (word) { if (await page.locator('#tFb').isHidden()) { await write(page, '#tPad', await strokesOf(page, '大')); await page.click('#tAnswer'); } } return answer(page, await strokesOf(page, c)); };
    let fb = await put(alt);
    check(name + ' → 書き直し', /その字でも合うよ/.test(fb) && new RegExp(ch === '讀' ? '22' : '16').test(fb) && await page.locator('#tNext').isHidden(), fb.slice(0, 120));
    fb = await put(times === 2 ? alt : ch);
    const next = await page.locator('#tNext').isVisible();
    if (times === 1) check(name + ' のあと、出題の字を書くと 正解', next && /せいかい|正解/.test(fb), fb.slice(0, 120));
    await page.click('#tNext'); await page.waitForSelector('#rList .ritem');
    const rec = await record(page, ch), list = (await page.locator('#rList').innerText()) + (await page.locator('#rNote').innerText());
    const errs = page.errors.filter((e) => !/reading 'waiting'/.test(e));
    if (times === 2) check(name + ' を2回 → まちがいに しない', next && /間違いにはしません/.test(fb) && /ほかの字で書いた/.test(list) && (!rec || rec.status !== 'weak') && !errs.length, [fb.slice(0, 120), list.replace(/\s+/g, ' ').slice(0, 160), rec && rec.status, errs].join(' / '));
    if (times === 1) check(name + ' のあとの正解は 記録に入る', !!rec && rec.status !== 'weak' && !errs.length, [JSON.stringify(rec), errs].join());
    await page.context().close();
  }));
  await Promise.all([['11', '棲', '栖', false], ['12', '拜', '拝', false], ['12', '鐵', '鉄', true]].map(async ([lv, ch, alt, word]) => {
    const page = await open('kanken', { serviceWorkers: 'block' });
    await page.context().route(/js\/grades\.js/, async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: await res.text() + `;window.POPKANJI_QCHARS["${lv}"]="${ch}";` }); });
    await page.goto(base + '?alt2#grade'); if (word) await page.click('#gKind button[data-kind=word]');
    await page.click(`#gList .grade[data-g="${lv}"]`); await page.click('#gStart'); await ready(page, '#tPad', '#v-test:not([hidden])');
    let fb = '';
    if (word) { await write(page, '#tPad', await strokesOf(page, alt)); await page.click('#tAnswer'); } else fb = await answer(page, await strokesOf(page, alt));
    if (ch === '拜') {
      check('「拜」の問題に 1画少ない「拝」 → 画数と、離すことも 知らせる', /その字でも合うよ/.test(fb) && /9画。1画ずつ離そう/.test(fb), fb.slice(0, 120));
    } else if (!word) {   // 書いた字も 同じ級の字
      check(`「${ch}」の問題に 同じ級の「${alt}」 → 「この級の字で」と言わない`, /その字でも合うよ/.test(fb) && /別の字を書いてみよう/.test(fb) && !/この級/.test(fb), fb.slice(0, 120));
      fb = await answer(page, await strokesOf(page, alt));
      check('2回め →「この問題の字はこれです」', /この問題の字はこれです/.test(fb) && !/この級/.test(fb), fb.slice(0, 120));
    } else {
      fb = await answer(page, await strokesOf(page, '道', true));
      check('熟語: ほかの字と となりの字の画数ちがい → 両方 知らせる', /1字目は、その字でも合うよ/.test(fb) && /21画/.test(fb) && /2字目は *12画/.test(fb) && await page.locator('#tNext').isHidden(), fb.slice(0, 160));
    }
    await page.context().close();
  }));
}

main()
  .catch((e) => { failed++; console.log('  FAIL テストが止まった: ' + e.message); })
  .finally(async () => {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`\n${passed} 件合格 / ${failed} 件失敗`);
    process.exitCode = failed ? 1 : 0;
  });
