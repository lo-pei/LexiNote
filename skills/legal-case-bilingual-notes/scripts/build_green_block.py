#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Insert a green vocabulary block after a paragraph.

Usage:
    python build_green_block.py book.docx --after "¶  1" \
        --entry "hold /həʊld/ v. 裁定；用法：we hold that..." \
        --entry "find /faɪnd/ v. 认定；用法：the court found that..."

The block copies the shading / left border / spacing of an existing
paragraph starting with "词汇". If none exists, it creates the standard
green block formatting from SKILL.md.
"""
import argparse
import copy
import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

GREEN = '1B5E20'
CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'


def run(text, bold=False):
    r = OxmlElement('w:r')
    rPr = OxmlElement('w:rPr')
    if bold:
        rPr.append(OxmlElement('w:b'))
    sz = OxmlElement('w:sz'); sz.set(qn('w:val'), '17'); rPr.append(sz)
    c = OxmlElement('w:color'); c.set(qn('w:val'), GREEN); rPr.append(c)
    r.append(rPr)
    t = OxmlElement('w:t'); t.set(qn('xml:space'), 'preserve'); t.text = text
    r.append(t)
    return r


def br():
    r = OxmlElement('w:r')
    r.append(OxmlElement('w:br'))
    return r


def make_pPr():
    pPr = OxmlElement('w:pPr')
    pBdr = OxmlElement('w:pBdr')
    left = OxmlElement('w:left')
    left.set(qn('w:val'), 'single')
    left.set(qn('w:color'), '2E7D32')
    left.set(qn('w:sz'), '18')
    left.set(qn('w:space'), '6')
    pBdr.append(left)
    pPr.append(pBdr)
    shd = OxmlElement('w:shd')
    shd.set(qn('w:val'), 'clear'); shd.set(qn('w:fill'), 'E8F5E9')
    pPr.append(shd)
    sp = OxmlElement('w:spacing')
    sp.set(qn('w:before'), '20'); sp.set(qn('w:after'), '120')
    sp.set(qn('w:line'), '276'); sp.set(qn('w:lineRule'), 'auto')
    pPr.append(sp)
    ind = OxmlElement('w:ind'); ind.set(qn('w:left'), '0'); ind.set(qn('w:right'), '170')
    pPr.append(ind)
    jc = OxmlElement('w:jc'); jc.set(qn('w:val'), 'left')
    pPr.append(jc)
    return pPr


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('docx')
    ap.add_argument('--after', required=True, help='anchor paragraph text prefix')
    ap.add_argument('--entry', action='append', required=True)
    args = ap.parse_args()

    d = docx.Document(args.docx)
    anchor = None
    for p in d.paragraphs:
        if p.text.strip().startswith(args.after):
            anchor = p
            break
    if anchor is None:
        raise SystemExit('anchor not found: ' + args.after)

    template = None
    for p in d.paragraphs:
        if p.text.strip().startswith('词汇') and not p.text.strip().startswith('词汇与词义辨析'):
            template = p
            break

    new_p = OxmlElement('w:p')
    if template is not None and template._p.pPr is not None:
        new_p.append(copy.deepcopy(template._p.pPr))
    else:
        new_p.append(make_pPr())

    new_p.append(run('词汇', True))
    for i, text in enumerate(args.entry):
        num = CIRCLED[i] if i < len(CIRCLED) else f'{i + 1} '
        new_p.append(br())
        new_p.append(run(num, True))
        new_p.append(run(' '))
        new_p.append(run(text))

    anchor._p.addnext(new_p)
    d.save(args.docx)
    print('inserted green block after:', anchor.text[:40])


if __name__ == '__main__':
    main()
