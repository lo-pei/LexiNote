#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Extract text from a source file or URL before translation.

Usage:
    python intake_source.py 666.pdf
    python intake_source.py https://example.com/case.html --out source/case.txt
    python intake_source.py judgment.docx --out source/judgment.txt

Supported: PDF, DOCX, TXT, MD, HTML, http(s) URL.
If extraction fails or the result is empty, exits 1 with a clear message.
"""
import argparse
import os
import re
import sys


def from_url(url):
    import requests
    from bs4 import BeautifulSoup
    headers = {'User-Agent': 'Mozilla/5.0 (compatible; legal-case-notes/1.0)'}
    r = requests.get(url, headers=headers, timeout=30)
    r.raise_for_status()
    r.encoding = r.apparent_encoding or r.encoding
    soup = BeautifulSoup(r.text, 'html.parser')
    for tag in soup(['script', 'style', 'nav', 'footer', 'header', 'noscript']):
        tag.decompose()
    text = soup.get_text('\n')
    return clean(text)


def from_pdf(path):
    import pymupdf
    doc = pymupdf.open(path)
    return clean('\n'.join(page.get_text() for page in doc))


def from_docx(path):
    import docx
    d = docx.Document(path)
    parts = [p.text for p in d.paragraphs]
    for t in d.tables:
        for row in t.rows:
            parts.append('\t'.join(c.text for c in row.cells))
    return clean('\n'.join(parts))


def from_html_file(path):
    from bs4 import BeautifulSoup
    with open(path, encoding='utf-8', errors='ignore') as f:
        soup = BeautifulSoup(f.read(), 'html.parser')
    for tag in soup(['script', 'style', 'nav', 'footer', 'header', 'noscript']):
        tag.decompose()
    return clean(soup.get_text('\n'))


def from_text(path):
    for enc in ('utf-8', 'utf-8-sig', 'gb18030'):
        try:
            with open(path, encoding=enc) as f:
                return clean(f.read())
        except UnicodeDecodeError:
            continue
    raise SystemExit('无法解码文本文件：' + path)


def clean(text):
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    text = re.sub(r'[ \t]+\n', '\n', text)
    text = re.sub(r'\n{4,}', '\n\n\n', text)
    return text.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('source', help='file path or http(s) URL')
    ap.add_argument('--out', help='output .txt path')
    args = ap.parse_args()

    src = args.source.strip()
    try:
        if src.startswith(('http://', 'https://')):
            text = from_url(src)
        elif not os.path.exists(src):
            raise SystemExit('文件不存在：' + src)
        else:
            ext = os.path.splitext(src)[1].lower()
            if ext == '.pdf':
                text = from_pdf(src)
            elif ext == '.docx':
                text = from_docx(src)
            elif ext in ('.html', '.htm'):
                text = from_html_file(src)
            elif ext in ('.txt', '.md', '.markdown'):
                text = from_text(src)
            else:
                raise SystemExit('不支持的文件类型：' + ext + '（支持 PDF/DOCX/TXT/MD/HTML/URL）')
    except SystemExit:
        raise
    except Exception as e:
        raise SystemExit('提取失败：' + str(e))

    if not text or len(text) < 20:
        raise SystemExit('无法翻译：源文件/网页正文为空或提取失败。')

    out = args.out or ('source/' + (os.path.basename(src).rsplit('.', 1)[0] or 'extracted') + '.txt')
    os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        f.write(text)

    print('extracted chars:', len(text))
    print('saved:', out)
    print('--- preview ---')
    print(text[:1500])


if __name__ == '__main__':
    main()
