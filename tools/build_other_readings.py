# 読みの問題の選択肢に出さない「ほかの読み」を作る → data/other-readings.json
#   その字の読みとして辞書にある（KANJIDIC2）、または 文の中の語をそう読める（JMdict）ものは、
#   問題データにない読みでも まちがいの選択肢に入れない（家に「うち」、端に「はじ」など）。
#   選択肢の候補（同じ学年・級の問題に出る読み。小学校は 1〜6年ぜんぶ）に入っているものだけ書く。
# usage: python3 tools/build_other_readings.py <jamdict.db>（EDRDG の JMdict / KANJIDIC2、CC BY-SA 4.0）
import sqlite3, json, collections, sys
db = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True)
hira = lambda s: ''.join(chr(ord(c) - 0x60) if 'ァ' <= c <= 'ヶ' else c for c in s)
own = collections.defaultdict(set)
for lit, v in db.execute("select c.literal, r.value from reading r join rm_group g on r.gid=g.ID join character c on c.ID=g.cid where r.r_type in ('ja_on','ja_kun')"):
    own[lit].add(hira(v.replace('-', '')))
restr, words, kana = collections.defaultdict(set), collections.defaultdict(list), collections.defaultdict(set)
for k, t in db.execute('select kid, text from KNR'): restr[k].add(t)
for i, t in db.execute('select idseq, text from Kanji'): words[i].append(t)
for kid, i, t, nokanji in db.execute('select ID, idseq, text, nokanji from Kana'):
    if nokanji: continue
    for w in words.get(i, []):
        if kid not in restr or w in restr[kid]: kana[w].add(hira(t))

data = {g: json.load(open('data/questions/g%d.json' % g)) for g in range(1, 13)}
blank = lambda q: [t for t in q['tokens'] if 'b' in t and t.get('r')]
pools = {g: {t['r'] for q in d['questions'] for t in blank(q)} for g, d in data.items()}
sho = set().union(*(pools[g] for g in range(1, 7)))
out = {}
for g, d in data.items():
    pool = sho if g <= 6 else pools[g]
    for ch in d['kanji']:
        found = set()
        for v in own[ch]:   # い.える → 送りがなの前まで、または その一部
            stem, full = v.split('.')[0], v.replace('.', '')
            found |= {r for r in pool if r == stem or ('.' in v and full.startswith(r) and len(r) >= len(stem))}
        for q in d['questions']:
            if q['kanji'] != ch: continue
            u = []
            for t in q['tokens']:
                if 'b' in t: u.append((t['b'], t.get('r', ''), True))
                elif 'k' in t: u.append((t['k'], t.get('r', ''), False))
                else: u += [(c, hira(c), False) for c in t.get('t', '')]
            x = next(i for i, a in enumerate(u) if a[2])
            stop = lambda i: u[i][0].strip() == '' or u[i][0] in '、。「」'
            a = x
            while a >= 0 and a > x - 7 and not stop(a):
                b = x
                while b < len(u) and b < x + 8 and not stop(b):
                    head, tail = ''.join(p[1] for p in u[a:x]), ''.join(p[1] for p in u[x + 1:b + 1])
                    for r in kana.get(''.join(p[0] for p in u[a:b + 1]), ()):
                        if r.startswith(head) and r.endswith(tail) and len(r) > len(head) + len(tail):
                            mid = r[len(head):len(r) - len(tail)]
                            if mid in pool: found.add(mid)
                    b += 1
                a -= 1
        k = d['kanji'][ch]   # アプリが すでに 外している読みは 書かない
        have = {hira(r) for r in k['on']} | {t['r'] for q in d['questions'] if q['kanji'] == ch for t in blank(q)}
        rest = sorted(r for r in found if r not in have and not any(hira(y).startswith(r) for y in k['kun']))
        if rest: out[ch] = rest
with open('data/other-readings.json', 'w') as f:
    f.write('{\n' + ',\n'.join(json.dumps(c, ensure_ascii=False) + ': ' + json.dumps(r, ensure_ascii=False) for c, r in sorted(out.items())) + '\n}\n')
print(len(out), '字', sum(map(len, out.values())), '個')
