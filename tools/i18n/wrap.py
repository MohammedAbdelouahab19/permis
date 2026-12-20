#!/usr/bin/env python3
"""Wrap every user-visible Darija string of a JS file in _t('…{0}…', args) — one-off source transform.

- 'quoted' / "quoted" strings with Arabic letters      -> _t('…')            (HTML inside -> handled like a template)
- `template` literals: each text run between block tags -> ${_t('… {0} …', expr)}
  (inline tags <b> <strong> <em> <bdi> <br> stay inside the run so a sentence is translated whole)
- attribute values with Arabic (aria-label="…")       -> aria-label="${_t('…')}"
In Darija _t returns the source with the args put back, so the rendered output is byte-identical.
Usage: python3 wrap.py file.js [...]   (rewrites in place, prints a report)
"""
import re, sys

AR = re.compile(r'[\u0621-\u064A]')
INLINE = re.compile(r'^</?(b|strong|em|bdi)(\s[^>]*)?>$|^<br\s*/?>$')


class Src:
    def __init__(self, s): self.s, self.i = s, 0
    def peek(self, k=0): return self.s[self.i + k] if self.i + k < len(self.s) else ''


def js_quote(text):
    return "'" + text.replace('\\', '\\\\').replace("'", "\\'").replace('\n', '\\n') + "'"


def call(key, args):
    return '_t(' + js_quote(key) + ''.join(', ' + a for a in args) + ')'


# ---------------- scanner ----------------
REGEX_PREV = set('(,=:[!&|?{};+-*%<>~^')


def scan_code(src, stop_at_brace):
    """Copy code until a closing } at depth 0 (when stop_at_brace). Strings/templates are transformed."""
    out, depth, last_sig = [], 0, ''
    s = src.s
    while src.i < len(s):
        c = s[src.i]
        if c == '/' and src.peek(1) == '/':
            j = s.find('\n', src.i); j = len(s) if j < 0 else j
            out.append(s[src.i:j]); src.i = j; continue
        if c == '/' and src.peek(1) == '*':
            j = s.find('*/', src.i + 2) + 2
            out.append(s[src.i:j]); src.i = j; continue
        if c == '/' and (last_sig in REGEX_PREV or last_sig == '' or re.search(r'(return|typeof|case)\s*$', ''.join(out[-3:]))):
            # regex literal
            j = src.i + 1; in_cls = False
            while j < len(s):
                ch = s[j]
                if ch == '\\': j += 2; continue
                if ch == '[': in_cls = True
                elif ch == ']': in_cls = False
                elif ch == '/' and not in_cls: break
                j += 1
            j += 1
            while j < len(s) and s[j].isalpha(): j += 1
            out.append(s[src.i:j]); src.i = j; last_sig = 'x'; continue
        if c in '\'"':
            j = src.i + 1
            while s[j] != c:
                j += 2 if s[j] == '\\' else 1
            raw = s[src.i + 1:j]; src.i = j + 1
            out.append(conv_string(raw, c)); last_sig = 'x'; continue
        if c == '`':
            src.i += 1
            out.append(scan_template(src)); last_sig = 'x'; continue
        if c == '{': depth += 1
        if c == '}':
            if depth == 0 and stop_at_brace:
                src.i += 1
                return ''.join(out)
            depth -= 1
        out.append(c); src.i += 1
        if not c.isspace(): last_sig = c if not (c.isalnum() or c in '_$.') else 'x'
        if c in ')]': last_sig = 'x'
    return ''.join(out)


def scan_template(src):
    """src.i is just after the opening backtick. Returns the transformed template (with backticks)."""
    parts = []  # ('s', raw) | ('e', code)
    buf = []; s = src.s
    while True:
        c = s[src.i]
        if c == '\\':
            buf.append(s[src.i:src.i + 2]); src.i += 2; continue
        if c == '`':
            src.i += 1; break
        if c == '$' and src.peek(1) == '{':
            parts.append(('s', ''.join(buf))); buf = []
            src.i += 2
            parts.append(('e', scan_code(src, True)))
            continue
        buf.append(c); src.i += 1
    parts.append(('s', ''.join(buf)))
    return '`' + conv_template(parts) + '`'


def conv_string(raw, q):
    if not AR.search(raw):
        return q + raw + q
    if '<' in raw and '`' not in raw and '${' not in raw:
        text = raw.replace("\\'", "'").replace('\\"', '"')
        return '`' + conv_template([('s', text)]) + '`'
    text = raw.replace("\\'", "'").replace('\\"', '"')
    return call(text, [])


# ---------------- template conversion ----------------
def tokens(parts):
    """Split into atoms: ('txt', str) ('tag', [pieces]) ('e', code). Tags may contain expressions."""
    toks = []
    in_tag = None
    for kind, val in parts:
        if kind == 'e':
            if in_tag is not None: in_tag.append(('e', val))
            else: toks.append(('e', val))
            continue
        i = 0
        while i < len(val):
            if in_tag is None:
                j = val.find('<', i)
                if j < 0: toks.append(('txt', val[i:])); break
                if j > i: toks.append(('txt', val[i:j]))
                in_tag = [('s', '<')]; i = j + 1
            else:
                j = val.find('>', i)
                if j < 0: in_tag.append(('s', val[i:])); break
                in_tag.append(('s', val[i:j + 1])); toks.append(('tag', in_tag)); in_tag = None; i = j + 1
    if in_tag is not None: toks.append(('tag', in_tag))
    return toks


def tag_plain(pieces):
    return ''.join(v if k == 's' else '${' + v + '}' for k, v in pieces)


def conv_tag(pieces):
    """Translate Arabic attribute values inside one tag."""
    plain = tag_plain(pieces)
    if not AR.search(''.join(v for k, v in pieces if k == 's')):
        return plain
    # rebuild with placeholders for exprs
    exprs = [v for k, v in pieces if k == 'e']
    marked = ''.join(v if k == 's' else '\x00%d\x00' % exprs.index(v) for k, v in pieces)

    def attr(m):
        val = m.group(2)
        if not AR.search(re.sub(r'\x00\d+\x00', '', val)):
            return m.group(0)
        args, key = [], val
        for n in sorted(set(int(x) for x in re.findall(r'\x00(\d+)\x00', val))):
            key = key.replace('\x00%d\x00' % n, '{%d}' % len(args)); args.append(exprs[n])
        return m.group(1) + '="${' + call(key, args) + '}"'
    marked = re.sub(r'([\w-]+)="([^"]*)"', attr, marked)
    return re.sub(r'\x00(\d+)\x00', lambda m: '${' + exprs[int(m.group(1))] + '}', marked)


def is_inline(tok):
    return tok[0] == 'tag' and all(k == 's' for k, _ in tok[1]) and INLINE.match(tag_plain(tok[1]))


def conv_template(parts):
    toks = tokens(parts)
    out = []
    run = []

    def flush():
        if not run: return
        has_ar = any(k == 'txt' and AR.search(v) for k, v in run)
        if not has_ar:
            out.extend(render(t) for t in run); run.clear(); return
        # keep leading/trailing whitespace and edge inline tags outside the key
        lo, hi = 0, len(run)
        lead, trail = [], []
        ws = lambda t: t[0] == 'txt' and not t[1].strip()
        while lo < hi and ws(run[lo]): lead.append(render(run[lo])); lo += 1
        while hi > lo and ws(run[hi - 1]): trail.insert(0, render(run[hi - 1])); hi -= 1
        # one inline tag pair around the whole sentence (<b>…</b>) stays outside the key
        inner_tags = [i for i in range(lo, hi) if is_inline(run[i])]
        if hi - lo >= 3 and inner_tags == [lo, hi - 1] and tag_plain(run[hi - 1][1]).startswith('</'):
            lead.append(render(run[lo])); trail.insert(0, render(run[hi - 1])); lo += 1; hi -= 1
        body = run[lo:hi]
        key, args = '', []
        for k, v in body:
            if k == 'txt': key += v
            elif k == 'e': key += '{%d}' % len(args); args.append(v)
            else: key += tag_plain(v)
        # whitespace at the key edges stays outside
        m = re.match(r'^(\s*)(.*?)(\s*)$', key, re.S)
        out.append(''.join(lead) + m.group(1) + '${' + call(m.group(2), args) + '}' + m.group(3) + ''.join(trail))
        run.clear()

    def render(t):
        k, v = t
        if k == 'txt': return v
        if k == 'e': return '${' + v + '}'
        return conv_tag(v)

    for t in toks:
        if t[0] == 'tag' and not is_inline(t):
            flush(); out.append(render(t))
        else:
            run.append(t)
    flush()
    res = ''.join(out)
    return res


def fix_edge_tags(code):
    return code


if __name__ == '__main__':
    for path in sys.argv[1:]:
        s = open(path, encoding='utf8').read()
        out = scan_code(Src(s), False)
        open(path, 'w', encoding='utf8').write(out)
        left = [l for l in out.split('\n') if AR.search(re.sub(r"_t\('(?:[^'\\]|\\.)*'", '', l)) and not l.strip().startswith(('//', '*', '/*'))]
        print(path, 'calls:', out.count('_t('), 'lines with Arabic outside _t:', len(left))
        for l in left[:40]: print('   ', l.strip()[:160])
