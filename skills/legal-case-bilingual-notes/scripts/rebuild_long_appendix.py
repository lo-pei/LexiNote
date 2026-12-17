#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Rebuild the long-sentence appendix (附录三) from a JSON list.

JSON format:
[
  {"num": "01", "ref": "¶21", "sentence": "In Lynch v. Overholser ..."},
  ...
]

Usage:
    python rebuild_long_appendix.py book.docx order.json

The list must contain the selected sentences (max 20), sorted by paragraph order
(¶ non-decreasing). Select the hardest 20 first, then sort by ¶ for output.
"""
import argparse
import json
import docx
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('docx')
    ap.add_argument('json')
    args = ap.parse_args()

    d = docx.Document(args.docx)
    items = json.load(open(args.json, encoding='utf-8'))

    # find appendix heading and intro
    head = intro = None
    for p in d.paragraphs:
        t = p.text.strip()
        if t.startswith('附录三') or t.startswith('附录四'):
            head = p
        elif head is not None and t.startswith('共 '):
            intro = p
            break
    if head is None or intro is None:
        raise SystemExit('appendix heading/intro not found')

    # delete old items
    for p in list(d.paragraphs):
        t = p.text
        if t[:2].isdigit() and '\u3000¶' in t:
            p._p.getparent().remove(p._p)

    # update intro
    for r in intro.runs:
        if r.text.startswith('共 '):
            r.text = f'共 {len(items)} 句，按英文原文段落顺序排列；序号后 ¶ 为英文原文段号。'

    anchor = intro._p
    for it in items:
        p = d.add_paragraph()
        pf = p.paragraph_format
        pf.left_indent = Cm(1.45)
        pf.first_line_indent = Cm(-1.45)
        pf.space_before = Pt(0)
        pf.space_after = Pt(4)
        pf.line_spacing = 1.15
        pf.alignment = WD_ALIGN_PARAGRAPH.LEFT
        pf.tab_stops.add_tab_stop(Cm(1.45))

        r = p.add_run(it['num'])
        r.bold = True
        r.font.size = Pt(10)
        r.font.name = 'Times New Roman'
        r.font.color.rgb = RGBColor(0x1B, 0x5E, 0x20)

        p.add_run('\u3000')

        r = p.add_run(it['ref'])
        r.font.size = Pt(8.5)
        r.font.name = 'Times New Roman'
        r.font.color.rgb = RGBColor(0x80, 0x80, 0x80)

        p.add_run('\t')

        r = p.add_run(it['sentence'])
        r.font.size = Pt(10)
        r.font.name = 'Times New Roman'
        r.font.color.rgb = RGBColor(0x1A, 0x1A, 0x1A)

        p._p.getparent().remove(p._p)
        anchor.addnext(p._p)
        anchor = p._p

    d.save(args.docx)
    print('rebuilt appendix with', len(items), 'items')


if __name__ == '__main__':
    main()
