#!/usr/bin/env python3
"""Work files for translating the strings that have no translation yet.

  python3 tools/i18n/chunk.py make <parts>          -> work/part-N.tsv      (id <TAB> Darija; '#' lines are context only)
  python3 tools/i18n/chunk.py check <lang> <N>      -> checks work/<lang>-N.tsv (id <TAB> translation) against part-N.tsv
  python3 tools/i18n/chunk.py join                  -> out/<lang>-new.json  (then run build.py)
work/ is temporary and is not committed. In the files a line break is written \\n.
"""
import glob, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.join(HERE, '../../app/data')
W = os.path.join(HERE, 'work'); os.makedirs(W, exist_ok=True)
AR = re.compile('[\u0621-\u064A]'); enc = lambda s: s.replace('\n', '\\n'); dec = lambda s: s.replace('\\n', '\n')
def have(lang):
    d = {}
    for f in glob.glob(os.path.join(HERE, 'out', lang + '-*.json')): d.update(json.load(open(f, encoding='utf8')))
    return d
def rows(f): return [l.rstrip('\n').split('\t', 1) for l in open(f, encoding='utf8') if l.strip() and not l.startswith('#')]

def make(n):
    done = set(have('ar')) & set(have('zgh'))
    todo = [x['s'] for x in json.load(open(os.path.join(HERE, 'data-strings.json'), encoding='utf8')) if x['s'] not in done]
    ids = {s: i for i, s in enumerate(todo)}; seen = set(); blocks = []
    def line(s, label):
        if s in ids and s not in seen: seen.add(s); return f'{ids[s]}\t{enc(s)}'
        return f'#  {label}: {enc(s)}'
    for q in json.load(open(os.path.join(APP, 'series.json'), encoding='utf8'))['questions']:
        ls = [line(q['question'], 'question')] + [line(a['text'], 'answer') for a in q['answers']] + [line(q.get('explanation') or '', 'explanation')]
        if any(not l.startswith('#') for l in ls): blocks.append([f"# --- {q['id']} · right answer {q['correct']}"] + ls)
    rest = [f'{ids[s]}\t{enc(s)}' for s in todo if s not in seen]
    for i in range(0, len(rest), 20): blocks.append(['# --- other texts (golden rules, titles)'] + rest[i:i + 20])
    size = sum(len(l) for b in blocks for l in b if not l.startswith('#')); parts = [[] for _ in range(n)]; acc = 0
    for b in blocks:
        parts[min(n - 1, int(acc * n / size))].extend(b); acc += sum(len(l) for l in b if not l.startswith('#'))
    for i, p in enumerate(parts, 1): open(os.path.join(W, f'part-{i}.tsv'), 'w', encoding='utf8').write('\n'.join(p) + '\n')
    print(len(todo), 'strings', size, 'chars', [sum(1 for l in p if not l.startswith('#')) for p in parts])

def check(lang, n):
    src = dict(rows(os.path.join(W, f'part-{n}.tsv'))); raw = rows(os.path.join(W, f'{lang}-{n}.tsv')); bad = 0
    got = {}
    for r in raw:
        if len(r) != 2 or not r[1].strip(): print('empty line', r); bad += 1; continue
        if r[0] in got: print('twice', r[0]); bad += 1
        got[r[0]] = r[1]
    miss = [k for k in src if k not in got]; extra = [k for k in got if k not in src]
    if miss: print(len(miss), 'missing:', ' '.join(miss[:40])); bad += len(miss)
    if extra: print('unknown ids:', extra[:20]); bad += len(extra)
    num = lambda s: sorted(re.findall(r'\d+(?:[.,]\d+)?', s))
    for k, v in got.items():
        s = src.get(k)
        if s is None: continue
        if num(s) != num(v): print(f'{k} numbers differ: {s}  =>  {v}'); bad += 1
        if lang == 'zgh' and AR.search(v): print(f'{k} Arabic letters: {v}'); bad += 1
        if lang == 'ar' and re.search(r'(?<![\u0621-\u064A])(ديال|باش|واش|دابا|بزاف|غادي|شنو|فين|علاش|هاد|كاين|خاص[كنو]|اللي|ماشي|طوموبيل|الطوموبيل|فران|الفران|الطوار|جوج|كيفاش|شكون|إلا كان)(?![\u0621-\u064A])', v): print(f'{k} Darija left? {v}'); bad += 1
    print('OK' if not bad else f'{bad} problems', len(got), '/', len(src))

def join():
    for lang in ('ar', 'zgh'):
        d = {}
        for f in sorted(glob.glob(os.path.join(W, 'part-*.tsv'))):
            n = re.search(r'part-(\d+)', f).group(1); t = os.path.join(W, f'{lang}-{n}.tsv')
            if not os.path.exists(t): print('no', t); continue
            src = dict(rows(f)); d.update({dec(src[k]): dec(v) for k, v in rows(t) if k in src})
        json.dump(d, open(os.path.join(HERE, 'out', f'{lang}-new.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1); print(lang, len(d))

a = sys.argv[1:]
{'make': lambda: make(int(a[1])), 'check': lambda: check(a[1], a[2]), 'join': join}[a[0]]()
