#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_notes_docx.py — 从内容 JSON 一键生成「判例英汉对照笔记」DOCX（按 SKILL.md §3 规格）。

用法：
    python scripts/build_notes_docx.py content.json -o 输出.docx

输入：内容 JSON（字段见 references/notes-content-model.md；完整样例 examples/alford-content.json）
输出：规范 DOCX（封面+图例在首页页脚、一段一译、绿→蓝→红注释块、真页底脚注、
      分部标题段前分页并中英居中、三份附录、页眉左对齐、页脚 — N / M —）。

本脚本实现 SKILL.md §3 的全部机械规则；内容（译文、块、脚注中文、术语表）由内容 JSON 提供。
依赖：python-docx。
"""
import argparse
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩"
CIRCLED_SET = set(CIRCLED)
SECTION_RE = re.compile(r"^(MR|MRS)\.?\s+(CHIEF\s+)?JUSTICE\s+[A-Z]")
WORD_RE = re.compile(r"[A-Za-z][A-Za-z’'\-]*")
ZH_TOKEN = re.compile(r"(\*\*.*?\*\*|⟦S\d+⟧|⟦N\d+⟧)")

# ---------- 基础排版工具 ----------


def set_fonts(run, ascii_font="Times New Roman", ea_font="宋体"):
    run.font.name = ascii_font
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), ascii_font)
    rFonts.set(qn("w:hAnsi"), ascii_font)
    rFonts.set(qn("w:eastAsia"), ea_font)


def style_run(run, size=11, bold=False, color=None, superscript=False):
    run.font.size = Pt(size)
    run.font.bold = bold
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    if superscript:
        run.font.superscript = True


def shade_para(p, fill):
    pPr = p._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    pPr.append(shd)


def border_para(p, color, sz=18, space=4, sides=("left",)):
    pPr = p._p.get_or_add_pPr()
    pBdr = pPr.find(qn("w:pBdr"))
    if pBdr is None:
        pBdr = OxmlElement("w:pBdr")
        pPr.append(pBdr)
    for side in sides:
        el = OxmlElement("w:" + side)
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), str(sz))
        el.set(qn("w:space"), str(space))
        el.set(qn("w:color"), color)
        pBdr.append(el)


def para_spacing(p, before=0, after=0, line=1.15, align=None, first_indent=None,
                 left_indent=None, right_indent=None):
    pf = p.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    if line:
        pf.line_spacing = line
    if align is not None:
        pf.alignment = align
    if first_indent is not None:
        pf.first_line_indent = first_indent
    if left_indent is not None:
        pf.left_indent = left_indent
    if right_indent is not None:
        pf.right_indent = right_indent


def exact_line(p, pt=12):
    pf = p.paragraph_format
    pf.line_spacing = Pt(pt)
    pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY


# ---------- 行内标记（中文） ----------


def add_zh_runs(p, text, size=11):
    for tok in ZH_TOKEN.split(text):
        if not tok:
            continue
        if tok.startswith("**") and tok.endswith("**") and len(tok) > 4:
            r = p.add_run(tok[2:-2])
            set_fonts(r)
            style_run(r, size, bold=True)
        elif tok.startswith("⟦S"):
            n = int(tok[2:-1])
            r = p.add_run(CIRCLED[(n - 1) % 10])
            set_fonts(r)
            style_run(r, 8, bold=True, color="1F4E79", superscript=True)
        elif tok.startswith("⟦N"):
            n = int(tok[2:-1])
            for chunk in ("[", "⟦FN:%d⟧" % n, "]"):
                r = p.add_run(chunk)
                set_fonts(r)
                style_run(r, 7.5, color="8B1A1A", superscript=True)
        else:
            r = p.add_run(tok)
            set_fonts(r)
            style_run(r, size)


# ---------- 英文圈码重排与术语加粗 ----------


def blue_term_candidates(entries):
    out = []
    for entry in entries:
        cut = entry.find("）：")
        head = entry[:cut] if cut >= 0 else entry
        lp = head.find("（")
        inner = head[lp + 1:] if lp >= 0 else ""
        inner = re.sub(r"/[^/]*/", " ", inner)
        cands = []
        for part in re.split(r"[，,；;]", inner):
            m = re.search(r"[A-Za-z][A-Za-z'’.\- ]*", part)
            if m:
                cand = m.group(0).strip(" .")
                if cand and cand not in cands:
                    cands.append(cand)
        stripped = re.sub(r"\s*\([^)]*\)", "", inner).strip()
        m = re.search(r"[A-Za-z][A-Za-z'’.\- ]*", stripped)
        if m:
            cand = m.group(0).strip(" .")
            if cand and cand not in cands:
                cands.append(cand)
        for base in list(cands):
            words = re.findall(r"[A-Za-z][A-Za-z’'\-]*", base)
            for w in (words[:1] + words[-1:]):
                if len(w) >= 4 and w not in cands:
                    cands.append(w)
        out.append(cands)
    return out


def _norm(s):
    return re.sub(r"[’']", "'", s).lower()


def _flex_word_eq(tw, cw):
    t, c = _norm(tw), _norm(cw)
    if t == c:
        return True
    if len(c) >= 4 and t.startswith(c) and 0 < len(t) - len(c) <= 3:
        return True
    if len(t) >= 4 and c.startswith(t) and 0 < len(c) - len(t) <= 3:
        return True
    return False


def _flex_match(text, pos, cand):
    words = [m for m in WORD_RE.finditer(text, 0, pos)]
    cw = WORD_RE.findall(cand)
    if not cw or len(words) < len(cw):
        return None
    last = words[-len(cw):]
    if all(_flex_word_eq(w.group(0), c) for w, c in zip(last, cw)):
        return (last[0].start(), pos)
    return None


def renumber_and_bold(text, cand_lists):
    matches = []
    for m in re.finditer(r"[①②③④⑤⑥⑦⑧⑨⑩]", text):
        p = m.start()
        best = None
        bestk = None
        for k, cands in enumerate(cand_lists):
            for cand in cands:
                hit = _flex_match(text, p, cand)
                if hit and (best is None or (hit[1] - hit[0]) > (best[1] - best[0])):
                    best = hit
                    bestk = k
        matches.append((p, ("①②③④⑤⑥⑦⑧⑨⑩"[bestk] if best else None), best))
    by_pos = {p: (ch, best) for p, ch, best in matches}
    out = []
    mapping = {}
    for i, ch0 in enumerate(text):
        mapping[i] = len(out)
        if i in by_pos:
            ch, _ = by_pos[i]
            if ch is not None:
                out.append(ch)
        else:
            out.append(ch0)
    mapping[len(text)] = len(out)
    spans = []
    for p, ch, best in matches:
        if best:
            spans.append((mapping[best[0]], mapping[best[1]]))
    return "".join(out), sorted(set(spans))


def add_en_runs(p, text, size=11, color="555555", bold_spans=()):
    mask = [False] * len(text)
    for a, b in bold_spans:
        for i in range(a, min(b, len(text))):
            mask[i] = True
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in CIRCLED_SET:
            r = p.add_run(ch)
            set_fonts(r)
            style_run(r, 8, bold=True, color="1F4E79", superscript=True)
            i += 1
            continue
        j = i
        while j < n and text[j] not in CIRCLED_SET and mask[j] == mask[i]:
            j += 1
        r = p.add_run(text[i:j])
        set_fonts(r)
        style_run(r, size, bold=mask[i], color=color)
        i = j


# ---------- 正文段落 ----------


def add_english_para(doc, text, marker_override=None, blue_entries=None,
                     page_break_before=False):
    p = doc.add_paragraph()
    if page_break_before:
        p.paragraph_format.page_break_before = True
    para_spacing(p, before=10, after=4, line=1.3, align=WD_ALIGN_PARAGRAPH.JUSTIFY)
    m = re.match(r"^(¶\s*\d+\s*　)(.*)$", text, re.S)
    if marker_override:
        body = m.group(2) if m else text
        r = p.add_run(marker_override + "　")
        set_fonts(r)
        style_run(r, 8, bold=True, color="9A9A9A")
    elif m:
        marker, body = m.groups()
        r = p.add_run(marker)
        set_fonts(r)
        style_run(r, 8, bold=True, color="9A9A9A")
    else:
        para_spacing(p, before=10, after=4, line=1.3, align=WD_ALIGN_PARAGRAPH.CENTER)
        body = text
    bold_spans = []
    if blue_entries:
        body, bold_spans = renumber_and_bold(body, blue_term_candidates(blue_entries))
    add_en_runs(p, body, bold_spans=bold_spans)
    return p


def add_chinese_para(doc, text, centered=False):
    p = doc.add_paragraph()
    if centered:
        para_spacing(p, before=0, after=10, line=1.3, align=WD_ALIGN_PARAGRAPH.CENTER)
    else:
        para_spacing(p, before=0, after=10, line=1.3, align=WD_ALIGN_PARAGRAPH.JUSTIFY,
                     first_indent=Pt(22))
    add_zh_runs(p, text)
    return p


def add_green_block(doc, entries):
    if not entries:
        return
    p = doc.add_paragraph()
    para_spacing(p, before=4, after=8, line=1.15, align=WD_ALIGN_PARAGRAPH.LEFT,
                 right_indent=Pt(8.5))
    exact_line(p, 12)
    shade_para(p, "E8F5E9")
    border_para(p, "2E7D32")
    for idx, entry in enumerate(entries):
        if idx:
            p.add_run().add_break()
        r = p.add_run(entry)
        set_fonts(r)
        style_run(r, 8.5, color="1B5E20")


def add_blue_block(doc, entries):
    total = len(entries)
    for idx, entry in enumerate(entries):
        p = doc.add_paragraph()
        para_spacing(p, before=4 if idx == 0 else 0,
                     after=8 if idx == total - 1 else 0,
                     line=1.15, align=WD_ALIGN_PARAGRAPH.JUSTIFY,
                     right_indent=Pt(8.5))
        exact_line(p, 12)
        shade_para(p, "EAF1F8")
        border_para(p, "2E74B5")
        cut = entry.find("）：")
        head, tail = (entry[:cut + 2], entry[cut + 2:]) if cut >= 0 else (entry, "")
        r = p.add_run(head)
        set_fonts(r)
        style_run(r, 8.5, bold=True, color="1F4E79")
        if tail:
            r = p.add_run(tail)
            set_fonts(r)
            style_run(r, 8.5, color="1F3864")


def add_red_block(doc, entries):
    for entry in entries:
        p = doc.add_paragraph()
        para_spacing(p, before=4, after=8, line=1.15, align=WD_ALIGN_PARAGRAPH.JUSTIFY,
                     right_indent=Pt(8.5))
        exact_line(p, 12)
        shade_para(p, "FBE9E7")
        border_para(p, "C00000")
        cut = entry.find("：“")
        head, tail = (entry[:cut + 2], entry[cut + 2:]) if cut >= 0 else (entry, "")
        r = p.add_run(head)
        set_fonts(r)
        style_run(r, 8.5, bold=True, color="7B1E1E")
        if tail:
            r = p.add_run(tail)
            set_fonts(r)
            style_run(r, 8.5, color="7B1E1E")


# ---------- 封面 / 页眉页脚 ----------


def add_cover(doc, cover):
    def cov(text, size, bold=False, color="1A1A1A", before=0, after=0):
        p = doc.add_paragraph()
        para_spacing(p, before=before, after=after, line=1.0,
                     align=WD_ALIGN_PARAGRAPH.CENTER)
        r = p.add_run(text)
        set_fonts(r)
        style_run(r, size, bold=bold, color=color)
        return p

    cov(cover["eyebrow"], 9, True, "6B6B6B", before=52)
    cov(cover["title_en"], 22, True, "1A1A1A", after=2)
    cov(cover["title_zh"], 18, True, "1A1A1A", after=8)
    cov(cover["citation_line"], 10.5, False, "555555", after=14)
    cov("", 10.5)
    cov(cover["tagline"], 12, True, "1F4E79", after=6)
    cov(cover["source_line"], 9, False, "555555")
    cov(cover["note_line"], 9, False, "555555")


def add_header_footer(doc, meta):
    section = doc.sections[0]
    section.different_first_page_header_footer = True

    hp = section.header.paragraphs[0]
    hp.text = ""
    para_spacing(hp, after=4, line=1.0, align=WD_ALIGN_PARAGRAPH.LEFT)
    r = hp.add_run(meta["header_text"])
    set_fonts(r)
    style_run(r, 9, color="6B6B6B")
    border_para(hp, "D9D9D9", sz=4, space=4, sides=("bottom",))

    fp = section.footer.paragraphs[0]
    fp.text = ""
    para_spacing(fp, before=4, line=1.0, align=WD_ALIGN_PARAGRAPH.CENTER)

    def add_field(paragraph, instr_text):
        f1 = OxmlElement("w:fldChar")
        f1.set(qn("w:fldCharType"), "begin")
        it = OxmlElement("w:instrText")
        it.set(qn("xml:space"), "preserve")
        it.text = instr_text
        f2 = OxmlElement("w:fldChar")
        f2.set(qn("w:fldCharType"), "end")
        rr = paragraph.add_run()
        rr._r.append(f1)
        rr._r.append(it)
        rr._r.append(f2)
        style_run(rr, 9)

    r = fp.add_run("— ")
    set_fonts(r)
    style_run(r, 9)
    add_field(fp, " PAGE ")
    r = fp.add_run(" / ")
    set_fonts(r)
    style_run(r, 9)
    add_field(fp, " NUMPAGES ")
    r = fp.add_run(" —")
    set_fonts(r)
    style_run(r, 9)

    # 首页页脚：日期 + 图例（始终固定于首页底部）
    legend = meta["legend"]
    ffp = section.first_page_footer
    fd = ffp.paragraphs[0]
    fd.text = ""
    para_spacing(fd, before=0, after=6, line=1.0, align=WD_ALIGN_PARAGRAPH.CENTER)
    r = fd.add_run(meta["cover"]["date"])
    set_fonts(r)
    style_run(r, 9, color="6B6B6B")

    fl = ffp.add_paragraph()
    para_spacing(fl, before=0, after=0, line=1.0, align=WD_ALIGN_PARAGRAPH.CENTER,
                 left_indent=Pt(6), right_indent=Pt(6))
    shade_para(fl, "FAFAFA")
    border_para(fl, "D9D9D9", sz=4, space=6, sides=("top", "bottom"))
    r = fl.add_run(legend["title"])
    set_fonts(r)
    style_run(r, 8.5, bold=True, color="404040")
    for label, color in legend["items"]:
        r = fl.add_run("　　")
        set_fonts(r)
        style_run(r, 8.5)
        r = fl.add_run(label)
        set_fonts(r)
        style_run(r, 8.5, color=color)
    fl.add_run().add_break()
    r = fl.add_run(legend["caption"])
    set_fonts(r)
    style_run(r, 7.5, color="808080")


# ---------- 附录 ----------


def add_appendix_heading(doc, text):
    p = doc.add_paragraph()
    para_spacing(p, before=2, after=8, line=1.15, align=WD_ALIGN_PARAGRAPH.LEFT)
    border_para(p, "1F3864", sz=10, space=1, sides=("bottom",))
    r = p.add_run(text)
    set_fonts(r)
    style_run(r, 15, bold=True, color="1A1A1A")


def cell_shade(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tcPr.append(shd)


def add_appendix1(doc, terms):
    add_appendix_heading(doc, "附录一　刑事诉讼术语对照表")
    table = doc.add_table(rows=1, cols=5)
    table.style = "Table Grid"
    widths = [Cm(1.2), Cm(4.2), Cm(3.0), Cm(5.8), Cm(2.2)]
    headers = ["序号", "英文术语", "中文译名", "释义", "依据"]
    for i, (cell, text) in enumerate(zip(table.rows[0].cells, headers)):
        cell.width = widths[i]
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        cell_shade(cell, "1F3864")
        p = cell.paragraphs[0]
        para_spacing(p, after=0, line=1.0,
                     align=WD_ALIGN_PARAGRAPH.LEFT if i == 3 else WD_ALIGN_PARAGRAPH.CENTER)
        r = p.add_run(text)
        set_fonts(r)
        style_run(r, 7.5, bold=True, color="FFFFFF")
    for n, rowdata in enumerate(terms, 1):
        row = table.add_row()
        for i, (cell, text) in enumerate(zip(row.cells, [str(n)] + list(rowdata))):
            cell.width = widths[i]
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            p = cell.paragraphs[0]
            para_spacing(p, after=0, line=1.0,
                         align=WD_ALIGN_PARAGRAPH.LEFT if i == 3 else WD_ALIGN_PARAGRAPH.CENTER)
            r = p.add_run(text)
            set_fonts(r)
            style_run(r, 8.5)


def add_appendix2(doc, data):
    add_appendix_heading(doc, "附录二　翻译节点说明与自检")

    def sub(title):
        p = doc.add_paragraph()
        para_spacing(p, before=3, after=1, line=1.0)
        r = p.add_run(title)
        set_fonts(r, "Times New Roman", "宋体")
        style_run(r, 11, bold=True)

    def bullet(text):
        p = doc.add_paragraph()
        para_spacing(p, before=0, after=1, line=1.0, align=WD_ALIGN_PARAGRAPH.JUSTIFY)
        r = p.add_run(text)
        set_fonts(r, "Times New Roman", "宋体")
        style_run(r, 10)

    sub("假朋友 / 法系差异")
    for item in data.get("false_friends", []):
        bullet(item)
    sub("情态动词强度")
    for item in data.get("modality", []):
        bullet(item)
    sub("长句逻辑")
    for item in data.get("long_logic", []):
        bullet(item)
    sub("通俗化自检")
    table = doc.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    widths = [Cm(2.4), Cm(4.6), Cm(4.0), Cm(5.4)]
    for i, (cell, text) in enumerate(zip(table.rows[0].cells,
                                         ["位置", "原文句法负担", "调整", "精确性未受损的理由"])):
        cell.width = widths[i]
        cell_shade(cell, "1F3864")
        p = cell.paragraphs[0]
        para_spacing(p, after=0, line=1.0)
        r = p.add_run(text)
        set_fonts(r)
        style_run(r, 7.5, bold=True, color="FFFFFF")
    for rowdata in data.get("plain_check", []):
        row = table.add_row()
        for i, (cell, text) in enumerate(zip(row.cells, rowdata)):
            cell.width = widths[i]
            p = cell.paragraphs[0]
            para_spacing(p, after=0, line=1.0)
            r = p.add_run(text)
            set_fonts(r)
            style_run(r, 8.5)
    sub("待核事项")
    for item in data.get("pending", []):
        bullet(item)


def add_appendix3(doc, sentences):
    add_appendix_heading(doc, "附录三　长难句汇总（完整句）")
    p = doc.add_paragraph()
    para_spacing(p, before=0, after=6, line=1.15)
    r = p.add_run("共 %d 句，按英文原文段落顺序排列；序号后 ¶ 为英文原文段号。" % len(sentences))
    set_fonts(r)
    style_run(r, 9, color="555555")
    for no, ref, sentence in sentences:
        p = doc.add_paragraph()
        para_spacing(p, before=0, after=4, line=1.15,
                     align=WD_ALIGN_PARAGRAPH.JUSTIFY,
                     left_indent=Cm(1.45), first_indent=Cm(-1.45))
        r = p.add_run(no + "　")
        set_fonts(r)
        style_run(r, 10, bold=True, color="1B5E20")
        r = p.add_run(ref)
        set_fonts(r)
        style_run(r, 8.5, color="808080")
        r = p.add_run("\t" + sentence)
        set_fonts(r)
        style_run(r, 10)


# ---------- 脚注注入（python-docx 不支持真脚注；占位符 ⟦FN:n⟧ 独占一个 run） ----------

_FN_HEAD = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
    '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr>'
    '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
    "<w:r><w:separator/></w:r></w:p></w:footnote>"
    '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr>'
    '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
    "<w:r><w:continuationSeparator/></w:r></w:p></w:footnote>"
)
_FN_STYLES = (
    '<w:style w:type="paragraph" w:styleId="FootnoteText">'
    '<w:name w:val="footnote text"/><w:basedOn w:val="Normal"/>'
    '<w:link w:val="FootnoteTextChar"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/>'
    '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
    '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>'
    '<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>'
    '<w:style w:type="character" w:styleId="FootnoteReference">'
    '<w:name w:val="footnote reference"/><w:basedOn w:val="DefaultParagraphFont"/>'
    '<w:uiPriority w:val="99"/><w:unhideWhenUsed/>'
    '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>'
    '<w:style w:type="character" w:customStyle="1" w:styleId="FootnoteTextChar">'
    '<w:name w:val="Footnote Text Char"/><w:basedOn w:val="DefaultParagraphFont"/>'
    '<w:link w:val="FootnoteText"/><w:uiPriority w:val="99"/>'
    '<w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>'
)


def inject_footnotes(src, dst, notes):
    """把 src 中的 ⟦FN:n⟧ 占位符 run 换成真脚注，写入 dst。"""
    import shutil
    import zipfile
    from xml.sax.saxutils import escape

    ph = re.compile(r"⟦FN:(\d+)⟧")
    run_ph = re.compile(r"<w:r>(?:(?!</w:r>).)*?⟦FN:(\d+)⟧(?:(?!</w:r>).)*?</w:r>", re.S)

    with zipfile.ZipFile(src) as z:
        names = z.namelist()
        blobs = {n: z.read(n) for n in names}

    doc = blobs["word/document.xml"].decode("utf-8")
    used = sorted({int(x) for x in ph.findall(doc)})
    doc, n_sub = run_ph.subn(
        lambda m: ('<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>'
                   f'<w:footnoteReference w:id="{m.group(1)}"/></w:r>'),
        doc,
    )
    if n_sub != len(used):
        raise RuntimeError("脚注占位符未全部替换（每个占位符须独占一个 run）")
    blobs["word/document.xml"] = doc.encode("utf-8")

    def para_xml(fid, text):
        runs = []
        for i, chunk in enumerate(str(text).split("\n")):
            if i:
                runs.append("<w:r><w:br/></w:r>")
            if chunk:
                runs.append(f'<w:r><w:t xml:space="preserve">{escape(chunk)}</w:t></w:r>')
        return (
            f'<w:footnote w:id="{fid}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>'
            '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>'
            '<w:r><w:t xml:space="preserve"> </w:t></w:r>'
            + "".join(runs) + "</w:p></w:footnote>"
        )

    blobs["word/footnotes.xml"] = (
        _FN_HEAD + "".join(para_xml(f, notes.get(str(f), notes.get(f, ""))) for f in used)
        + "</w:footnotes>"
    ).encode("utf-8")

    rels = blobs["word/_rels/document.xml.rels"].decode("utf-8")
    if "footnotes.xml" not in rels:
        ids = {int(m) for m in re.findall(r'Id="rId(\d+)"', rels)}
        new_id = f"rId{max(ids | {0}) + 1}"
        rels = rels.replace(
            "</Relationships>",
            f'<Relationship Id="{new_id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>',
        )
        blobs["word/_rels/document.xml.rels"] = rels.encode("utf-8")

    ct = blobs["[Content_Types].xml"].decode("utf-8")
    if "footnotes+xml" not in ct:
        ct = ct.replace(
            "</Types>",
            '<Override PartName="/word/footnotes.xml" ContentType="application/'
            'vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>',
        )
        blobs["[Content_Types].xml"] = ct.encode("utf-8")

    styles = blobs["word/styles.xml"].decode("utf-8")
    if 'w:styleId="FootnoteText"' not in styles:
        blobs["word/styles.xml"] = styles.replace("</w:styles>", _FN_STYLES + "</w:styles>").encode("utf-8")

    order = list(names) + ([] if "word/footnotes.xml" in names else ["word/footnotes.xml"])
    tmp = Path(dst).with_suffix(".tmp.docx")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for n in order:
            z.writestr(n, blobs[n])
    shutil.move(str(tmp), str(dst))
    return len(used)


# ---------- 主流程 ----------


def build(data, out_path):
    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(11)
    rPr = normal.element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.append(rFonts)
    rFonts.set(qn("w:eastAsia"), "宋体")

    section = doc.sections[0]
    section.page_width = Cm(21)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.2)
    section.bottom_margin = Cm(2.2)
    section.left_margin = Cm(2.4)
    section.right_margin = Cm(2.2)

    add_cover(doc, data["meta"]["cover"])
    add_header_footer(doc, data["meta"])

    doc.add_page_break()
    p = doc.add_paragraph()
    para_spacing(p, before=0, after=10, line=1.15, align=WD_ALIGN_PARAGRAPH.LEFT)
    r = p.add_run("正文")
    set_fonts(r, "Times New Roman", "宋体")
    style_run(r, 15, bold=True, color="1A1A1A")

    for item in data["items"]:
        en = item["en"]
        zh = item["zh"]
        marker_override = None
        if item.get("part"):
            marker_override = "¶  %s（%d）" % (item["para"], int(item["part"]))
        plain = re.sub(r"^¶\s*\d+\s*　", "", en)
        is_section_start = bool(SECTION_RE.match(plain))
        is_heading = is_section_start and (plain == en)
        add_english_para(doc, en, marker_override=marker_override,
                         blue_entries=item.get("blue", []),
                         page_break_before=is_section_start)
        add_chinese_para(doc, zh, centered=is_heading)
        add_green_block(doc, item.get("green", []))
        add_blue_block(doc, item.get("blue", []))
        add_red_block(doc, item.get("red", []))

    doc.add_page_break()
    add_appendix1(doc, data["appendix1"]["terms"])
    doc.add_page_break()
    add_appendix2(doc, data["appendix2"])
    doc.add_page_break()
    add_appendix3(doc, data["appendix3"]["long_sentences"])

    pre = str(Path(out_path).with_suffix(".pre.docx"))
    doc.save(pre)
    n = inject_footnotes(pre, out_path, data.get("footnotes", {}))
    Path(pre).unlink(missing_ok=True)
    print(f"saved: {out_path} (footnotes injected: {n})")


def main():
    ap = argparse.ArgumentParser(description="从内容 JSON 生成判例英汉对照笔记 DOCX")
    ap.add_argument("content", help="内容 JSON 文件")
    ap.add_argument("-o", "--output", required=True, help="输出 DOCX 路径")
    args = ap.parse_args()
    with open(args.content, encoding="utf-8") as fh:
        data = json.load(fh)
    build(data, args.output)


if __name__ == "__main__":
    main()