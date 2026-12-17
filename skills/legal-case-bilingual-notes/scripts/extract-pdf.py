#!/usr/bin/env python3
"""把 PDF 抽成 UTF-8 纯文本（用于英文法律 PDF）。

依赖 PyMuPDF：
    py -m pip install pymupdf

用法：
    py .trae/skills/legal-translation/scripts/extract-pdf.py <input.pdf> <output.txt>
"""

import sys

import fitz


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("用法：py extract-pdf.py <input.pdf> <output.txt>")
    source, target = sys.argv[1], sys.argv[2]
    document = fitz.open(source)
    text = "\n".join(page.get_text() for page in document)
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(text)
    print(f"pages={len(document)} chars={len(text)} articles={text.count('Article ')}")


if __name__ == "__main__":
    main()
