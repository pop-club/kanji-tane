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
const server = http.createServer((req, res) => {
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

async function open(mode) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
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
function strokesOf(page, ch, split) {
  return page.evaluate(([c, sp]) => {
    const lists = ['POPKANJI_KVG_REFS', 'POPKANJI_KVG_REFS_MID', 'POPKANJI_KVG_REFS_11', 'POPKANJI_KVG_REFS_12'];
    let st = null;
    for (const n of lists) { const hit = (window[n] || []).find((p) => p[0] === c); if (hit) { st = hit[2].map((x) => x.slice()); break; } }
    if (st && sp) {
      let i = 0; st.forEach((x, k) => { if (x.length > st[i].length) i = k; });
      const m = Math.floor(st[i].length / 2);
      st.splice(i, 1, st[i].slice(0, m + 1), st[i].slice(m));
    }
    return st;
  }, [ch, !!split]);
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

  console.log('画数がちがうとき');
  {
    const page = await startChar('大', 0, 'sho');   // 0 = 小1のタブ
    const extra = await strokesOf(page, '大', true);
    const top = await page.evaluate((st) => window.PopKanjiRecognizer.recognize(st, { width: 256, height: 256 }, 10)[0].char, extra);
    check('前提: 4画に分けた 大 も、読み取りの1位は 大', top === '大', top);
    for (let i = 1; i <= 2; i++) {
      const fb = await answer(page, extra);
      check(`テスト ${i}回目: 正解にせず、画数を伝えて書き直し`, fb.includes('3かくで かいてみよう') && !fb.includes('せいかい'), fb.slice(0, 60));
    }
    const fb = await answer(page, extra);
    check('テスト 3回目: 正解にも不正解にもしない', fb.includes('かくすうが あわなかった'), fb.slice(0, 60));
    await page.context().close();
  }
  {
    const page = await startChar('大', 0, 'sho');
    await answer(page, await strokesOf(page, '大', true));
    const fb = await answer(page, await strokesOf(page, '大'));
    check('書き直して画数が合えば正解', fb.includes('せいかい'), fb.slice(0, 60));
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
