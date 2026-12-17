#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Split one English paragraph and its Chinese translation at sentence boundaries.

Usage:
    python split_paragraphs.py book.docx --marker "¶  14" \
        --en-split "prior to pleading guilty." \
        --zh-split "未获得有效律师帮助⑤的主张。"

The script expects the paragraph to be unsplit. It creates:
    E1 (original) / C1 (original) / E2 (new) / C2 (new)
and leaves existing blue/red/green blocks after C2.

If the paragraph is already split, merge the two parts first (see SKILL.md).
"""
import argparse
import copy
import re
import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn


def find_eng(doc, marker):
    for i, p in enumerate(doc.paragraphs):
        if p.text.strip().startswith(marker):
            return i
    return None


def split_par(par, split_text):
    text = par.text
    pos = text.find(split_text)
    if pos < 0:
        raise SystemExit('split text not found: ' + split_text)
    cut = pos + len(split_text)

    acc = 0
    run_idx = None
    run_off = 0
    for i, r in enumerate(par.runs):
        ln = len(r.text)
        if acc + ln >= cut and cut > acc:
            run_idx = i
            run_off = cut - acc
            break
        acc += ln
    if run_idx is None:
        raise SystemExit('cannot locate split point in runs')

    r = par.runs[run_idx]
    full = r.text
    before, after = full[:run_off], full[run_off:]
    r.text = before

    new_p = OxmlElement('w:p')
    if par._p.pPr is not None:
        new_p.append(copy.deepcopy(par._p.pPr))
    if after:
        nr = OxmlElement('w:r')
        if r._r.rPr is not None:
            nr.append(copy.deepcopy(r._r.rPr))
        t = OxmlElement('w:t')
        t.set(qn('xml:space'), 'preserve')
        t.text = after
        nr.append(t)
        new_p.append(nr)
    for rr in list(par.runs[run_idx + 1:]):
        new_p.append(rr._r)

    par._p.addnext(new_p)
    return new_p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('docx')
    ap.add_argument('--marker', required=True, help='English paragraph marker, e.g. "¶  14"')
    ap.add_argument('--en-split', required=True)
    ap.add_argument('--zh-split', required=True)
    args = ap.parse_args()

    d = docx.Document(args.docx)
    i = find_eng(d, args.marker)
    if i is None:
        raise SystemExit('paragraph not found: ' + args.marker)

    E = d.paragraphs[i]
    C = d.paragraphs[i + 1]
    E2 = split_par(E, args.en_split)
    C2 = split_par(C, args.zh_split)

    # order: E, C, E2, C2
    C._p.addnext(E2)
    E2.addnext(C2)

    d.save(args.docx)
    print('split ok:', args.marker)
    print('E1', len(E.text.split()), 'E2', len(E2.text.split()))


if __name__ == '__main__':
    main()
