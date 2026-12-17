#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Unbold repeated terms after their first explanation.

Usage:
    python unbold_repeats.py book.docx            # dry run
    python unbold_repeats.py book.docx --apply    # save changes

How it works:
- Parses blue term blocks: `① 中文（English）：...`
- Keeps the bold runs in the block's own English/Chinese paragraphs.
- Unbolds matching bold runs elsewhere (exact, word-set, 5-char stem, Chinese
  exact/set/substring), skipping headings/all-bold paragraphs and long runs.
"""
import argparse
import re
import docx

CIRC = '①②③④⑤⑥⑦⑧⑨⑩'
TERM_RE = re.compile(r'^([①②③④⑤⑥⑦⑧⑨⑩])\s*(.+?)（(.+?)）：')
STOP = {'of', 'the', 'a', 'an'}


def is_term_block(t):
    return bool(t) and t[0] in CIRC and '）：' in t and '难句' not in t[:14] and not t.startswith('词汇')


def norm_en(s):
    s = s.replace('\u2019', "'").lower()
    s = re.sub(r'[^a-z0-9 ]+', ' ', s)
    return ' '.join(s.split())


def words(s):
    return tuple(sorted(w for w in norm_en(s).split() if w not in STOP))


def norm_zh(s):
    return re.sub(r'[^\u4e00-\u9fff]', '', s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('docx')
    ap.add_argument('--apply', action='store_true')
    args = ap.parse_args()

    d = docx.Document(args.docx)
    ps = d.paragraphs
    variants = []

    for i, p in enumerate(ps):
        t = p.text.strip()
        if not is_term_block(t):
            continue
        e = None
        for j in range(i - 1, -1, -1):
            if ps[j].text.strip().startswith('¶'):
                e = j
                break
        if e is None:
            continue
        c = e + 1
        for line in t.split('\n'):
            m = TERM_RE.match(line.strip())
            if not m:
                continue
            mk, zh, en = m.group(1), m.group(2).strip(), m.group(3).strip()
            etext = ctext = None
            for k, r in enumerate(ps[e].runs):
                if r.bold and r.text.strip() and k + 1 < len(ps[e].runs):
                    nxt = ps[e].runs[k + 1]
                    if nxt.text.strip() == mk and nxt.font.superscript:
                        etext = r.text.strip()
                        break
            for k, r in enumerate(ps[c].runs):
                if r.bold and r.text.strip() and k + 1 < len(ps[c].runs):
                    nxt = ps[c].runs[k + 1]
                    if nxt.text.strip() == mk and nxt.font.superscript:
                        ctext = r.text.strip()
                        break
            if etext:
                variants.append((etext, ctext or '', e, c))
            if en and en != etext:
                variants.append((en, zh, e, c))
            if ctext and zh and zh != ctext:
                variants.append((etext or en, zh, e, c))

    def match_en(txt):
        n = norm_en(txt)
        w = words(txt)
        out = []
        for en, zh, e, c in variants:
            ne = norm_en(en)
            if not ne:
                continue
            if n == ne or w == words(en):
                out.append((en, e, c))
            elif len(ne) >= 5 and len(n) >= 5 and ne[:5] == n[:5]:
                out.append((en, e, c))
        return out

    def match_zh(txt):
        n = norm_zh(txt)
        out = []
        if not n:
            return out
        for en, zh, e, c in variants:
            nz = norm_zh(zh)
            if not nz:
                continue
            if n == nz or set(n) == set(nz) or nz in n or n in nz:
                out.append((zh, e, c))
        return out

    changes = []
    for i, p in enumerate(ps):
        t = p.text.strip()
        if not t or is_term_block(t) or t.startswith('词汇'):
            continue
        if all(r.bold for r in p.runs if r.text.strip()) and len(t) > 20:
            continue
        for r in p.runs:
            if not r.bold or not r.text.strip() or len(r.text.strip()) > 60:
                continue
            txt = r.text.strip()
            hits = match_en(txt) if re.search(r'[A-Za-z]', txt) else match_zh(txt)
            if not hits:
                continue
            if any(i == e or i == c for _, e, c in hits):
                continue
            changes.append((i, txt, r))

    print('candidates:', len(changes))
    for i, txt, _ in changes:
        print(' ', i, repr(txt))

    if args.apply:
        for _, _, r in changes:
            r.bold = False
        d.save(args.docx)
        print('saved')
    else:
        print('dry run; add --apply to save')


if __name__ == '__main__':
    main()
