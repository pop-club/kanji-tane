#!/bin/sh
# 静的ホスティング用の書き出し
#   docs/  : GitHub Pages 用（index.html = 学習アプリ、verify.html = 読み取り検証ページ）
#   build/ : ローカル確認用（docs と同じ内容）
set -e
cd "$(dirname "$0")"
# 問題データを 学年・級ごとの JS に分ける（はじめに全部読まないで、使う学年のぶんだけ あとから読む）
#   build/q/<学年>.js・docs/q/<学年>.js … 書き出し先ごとに作る
#   js/grades.js の POPKANJI_QCHARS … 問題のある字の一覧（ホームの字数・育ち具合に使う）
QTMP=$(mktemp -d)
trap 'rm -rf "$QTMP"' EXIT
QTMP="$QTMP" python3 - <<'PY'
import json, glob, os
out = {}
for f in sorted(glob.glob('data/questions/g*.json')):
    d = json.load(open(f)); out[str(d['grade'])] = d
qdir = os.environ['QTMP']
g = json.load(open('data/grade-kanji.json'))['grades']
g.update(json.load(open('data/kanken-levels.json'))['kanji'])
qchars = {k: ''.join(v['kanji'].keys()) for k, v in out.items()}
open('js/grades.js', 'w').write('// 1〜6: 学年別漢字配当表（文部科学省、2020年度施行）、7〜10: 中学の字を漢検4級・3級・準2級・2級に分けたもの。build.sh が作成\nwindow.POPKANJI_GRADES = ' + json.dumps(g, ensure_ascii=False) + ';\n' +
  '// 問題のある字（学年・級ごと、問題データの順）。問題そのものは q/<学年>.js にあり、使うときに読む\nwindow.POPKANJI_QCHARS = ' + json.dumps(qchars, ensure_ascii=False) + ';\n')
# 読みの問題の選択肢に出さない ほかの読み（tools/build_other_readings.py）
other = json.load(open('data/other-readings.json'))
alt = json.load(open('data/alt-kanji.json'))
for k, d in out.items():
    for c, v in d['kanji'].items():
        if c in other: v['other'] = other[c]
    # 書いても まちがいに しない ほかの字（同じ文に合う 新旧の字など。人が 1問ずつ 見て決めたもの）
    for q in d['questions']:
        if q['id'] in alt: q['alt'] = alt[q['id']]
    open(os.path.join(qdir, k + '.js'), 'w').write('// 問題データ ' + k + '（data/questions/g' + k + '.json から build.sh が作成）\n// 熟語: JMdict (EDRDG, CC BY-SA 4.0) の共通語から選定 / 文: Pop-Kanji で作成\n(window.POPKANJI_QUESTIONS = window.POPKANJI_QUESTIONS || {})[' + json.dumps(k) + '] = ' + json.dumps(d, ensure_ascii=False, separators=(',', ':')) + ';\n')
PY
# バージョン（日時）。js の URL に ?v= を付け、更新したとき古いファイルがキャッシュから使われないようにする
VER=${APP_VERSION:-$(TZ=Asia/Tokyo date +%Y.%m.%d-%H%M)}   # APP_VERSION=... で指定もできる（確認用）
page() { # $1 = 元ファイル, $2 = 出力
  {
    printf '<!doctype html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    sed -n '1,/<\/style>/p' "$1"
    printf '</head>\n<body>\n'
    sed -n '/<\/style>/,$p' "$1" | tail -n +2
    printf '</body>\n</html>\n'
  } | sed -E "s#(<script src=\"[^\"?]+\.js)\"#\1?v=$VER\"#; s#__APP_VERSION__#$VER#g" > "$2"
}
for out in build docs; do
  rm -rf "$out" && mkdir -p "$out/vendor"
  page app.html "$out/index.html"
  page index.html "$out/verify.html"
  cp -r js icons "$out/"
  rm -f "$out/js/questions.js"   # 前の1つにまとめた問題データ（もう使わない）
  mkdir -p "$out/q" && cp "$QTMP"/*.js "$out/q/"
  # オフライン用（Service Worker）とホーム画面に追加するための manifest。sw.js にバージョンを書きこみ、更新すると新しいキャッシュの名前になる
  PRE=$(grep -o '<script src="[^"]*"' "$out/index.html" | sed 's/^<script src=//' | paste -sd, -)
  cp manifest.webmanifest "$out/"
  cp -r vendor/kanjicanvas vendor/kanjivg-refs "$out/vendor/"
  # 手本の小数を1けたに丸めて 6.7MB → 2.2MB にする（認識の結果は変わらない: tools/minify_check.js）
  python3 tools/minify_refs.py vendor/kanjicanvas/ref-patterns.js "$out/vendor/kanjicanvas/ref-patterns.js"
  # js の大きさ（バイト）も sw.js に書く。空や 途中までのファイルを とっておかないため
  SIZES=$(cd "$out" && find js q vendor -name '*.js' | sort | while read -r f; do printf '"%s":%d,' "$f" "$(wc -c < "$f")"; done | sed 's/,$//')
  sed "s#__APP_VERSION__#$VER#g; s#__PRECACHE__#$PRE#; s#__SIZES__#$SIZES#" sw.js > "$out/sw.js"
  touch "$out/.nojekyll"
  # Google Search Console の確認用ファイル（リポジトリ直下に置いたもの）も公開する
  for f in google*.html; do [ -f "$f" ] && cp "$f" "$out/"; done
done
