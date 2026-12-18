# -*- coding: utf-8 -*-
"""给 python-docx 生成的 .docx 注入真正的 Word 脚注。

python-docx（含 1.2）不支持脚注。本模块在保存之后重写 OOXML 包：
新增 word/footnotes.xml、登记关系与内容类型、补两个样式、把占位符换成 footnoteReference。

用法
----
    from docx import Document
    from docx_footnotes import inject

    d = Document()
    p = d.add_paragraph()
    p.add_run("The court appointed counsel")   # ← 占位符必须单独成 run
    p.add_run("⟦FN:1⟧")
    p.add_run(" and accepted the plea.")
    d.save("pre.docx")
    inject(Path("pre.docx"), Path("final.docx"), {1: "N. C. Gen. Stat. § 14-17 (1969)."})

两个必须知道的点
----------------
1. **占位符必须独占一个 run。** python-docx 会把一段文字放进同一个 <w:t>，
   若直接在 <w:t> 内部做字符串替换，会生成嵌套的 <w:r>，XML 非法，
   Word 与 LibreOffice 都会**静默丢掉整条脚注**（不报错，脚注就是不见）。
2. 脚注编号可以任意跳（如 1,2,5,7），Word 按 footnoteReference 的出现次序显示为 1,2,3…，
   所以正文引用与脚注条目只要 id 对应即可，不必连续。
"""
from __future__ import annotations

import re
import shutil
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

PH = re.compile(r"⟦FN:(\d+)⟧")
# 占位符所在的整个 <w:r>…</w:r>，整体替换（不能只换 <w:t> 里的字）
RUN_PH = re.compile(r"<w:r>(?:(?!</w:r>).)*?⟦FN:(\d+)⟧(?:(?!</w:r>).)*?</w:r>", re.S)

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

_HEAD = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
    f'<w:footnotes xmlns:w="{W}" xmlns:r="{R}">'
    '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr>'
    '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
    "<w:r><w:separator/></w:r></w:p></w:footnote>"
    '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr>'
    '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
    "<w:r><w:continuationSeparator/></w:r></w:p></w:footnote>"
)

_STYLES = (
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


def _para(fid: int, text: str) -> str:
    runs = []
    for i, chunk in enumerate(text.split("\n")):
        if i:
            runs.append("<w:r><w:br/></w:r>")
        if chunk:
            runs.append(f'<w:r><w:t xml:space="preserve">{escape(chunk)}</w:t></w:r>')
    return (
        f'<w:footnote w:id="{fid}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>'
        '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>'
        '<w:r><w:t xml:space="preserve"> </w:t></w:r>'
        + "".join(runs)
        + "</w:p></w:footnote>"
    )


def inject(src: Path, dst: Path, notes: dict[int, str]) -> int:
    """把 src 中的 ⟦FN:n⟧ 换成真脚注，输出 dst。返回注入的脚注条数。"""
    src, dst = Path(src), Path(dst)
    tmp = dst.with_suffix(".tmp.docx")

    with zipfile.ZipFile(src) as z:
        names = z.namelist()
        blobs = {n: z.read(n) for n in names}

    doc = blobs["word/document.xml"].decode("utf-8")
    used = sorted({int(x) for x in PH.findall(doc)})
    doc, n_sub = RUN_PH.subn(
        lambda m: (
            '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>'
            f'<w:footnoteReference w:id="{m.group(1)}"/></w:r>'
        ),
        doc,
    )
    if n_sub != len(used):
        raise RuntimeError(
            f"占位符未全部替换：替换 {n_sub} 处 / 编号 {len(used)} 个。"
            "检查占位符是否独占 run（每个占位符单独 add_run）。"
        )
    blobs["word/document.xml"] = doc.encode("utf-8")

    blobs["word/footnotes.xml"] = (
        _HEAD + "".join(_para(f, notes.get(f, "")) for f in used) + "</w:footnotes>"
    ).encode("utf-8")

    rels = blobs["word/_rels/document.xml.rels"].decode("utf-8")
    if "footnotes.xml" not in rels:
        ids = {int(m) for m in re.findall(r'Id="rId(\d+)"', rels)}
        new_id = f"rId{max(ids | {0}) + 1}"
        rels = rels.replace(
            "</Relationships>",
            f'<Relationship Id="{new_id}" Type="{R}/footnotes" Target="footnotes.xml"/></Relationships>',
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
        blobs["word/styles.xml"] = styles.replace("</w:styles>", _STYLES + "</w:styles>").encode("utf-8")

    order = list(names) + ([] if "word/footnotes.xml" in names else ["word/footnotes.xml"])
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for n in order:
            z.writestr(n, blobs[n])
    shutil.move(tmp, dst)
    return len(used)


if __name__ == "__main__":
    print(__doc__)
    print("占位符格式：⟦FN:1⟧（U+27E6 / U+27E7），每个占位符必须单独 add_run。")
