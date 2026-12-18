#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""sentence-structure-diagram :: make_diagram.py

把一份（或一批）JSON 结构稿渲染成「语法结构拆分图」PNG。

单句:
    python make_diagram.py content.json -o out.png
    python make_diagram.py content.json -o out.png --scale 3
    python make_diagram.py content.json -o out.pdf --format pdf

批量:
    python make_diagram.py --batch batch.json --outdir out/
    python make_diagram.py --dir  content/    --outdir out/ --prefix 长难句
    python make_diagram.py --batch batch.json --outdir out/ --format both

批量产出按句子在批次中的顺序编号命名（默认 前缀-01.png、前缀-02.png …），
同时写出 manifest.csv / index.md，保证文件顺序与句子顺序严格可追溯。

交付前必须问用户两件事，脚本把这两问固化成 --ask（打印/交互读取）与 --deliver（导出方式）：

    问 1／导出格式  --format：svg（默认推荐）/ pdf / png / both / all
    问 2／导出方式  --deliver：files（各自成文件）/ merged（另合成多页 PDF 合集）/ both（两者都要）

加 --ask 会打印两问的完整选项与默认推荐；在终端（TTY）下还会读入回答并直接生效，
非交互环境只打印卡片，由调用方把答案转成 --format / --deliver 后重跑。

导出格式 --format：png / pdf / svg / both（png+pdf）/ all（png+pdf+svg）。
交付推荐 svg（矢量、可二次编辑）；用户抱怨「像素不够」时给 svg 或 pdf，不要调 --scale。
PDF 走 Chrome 的 --print-to-pdf，页面尺寸精确等于内容尺寸、页边距 0，
文字与线条保留为矢量，清晰度不受倍率限制；版式与同参数 PNG 完全一致。

SVG 由已渲染的矢量 PDF 转换而来（不重新排版、不重采样），因此与 PDF 逐像素等价。
默认把文字转成轮廓路径，任何设备、任何字体环境下打开都一样，放大到任意倍数都不糊；
加 --svg-text 则保留 <text> 元素（体积小，但依赖打开者机器上有同名字体）。

只依赖 Python 标准库 + 本机 Chrome / Edge / Chromium（无头截图 / 打印）。
可选依赖 Pillow（PNG 无损重压，体积更小）。
"""

from __future__ import annotations

import argparse
import csv
import glob
import hashlib
import html as _html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL_DIR = os.path.dirname(HERE)
ASSET_DIR = os.path.join(SKILL_DIR, "assets")

CANVAS_W = 1240          # 默认 CSS 像素宽；--fit-width 会按内容收紧
DEFAULT_SCALE = 3        # 3 倍图 ≈ 3720 px 宽，A4 横向打印约 318 DPI
PROBE_WIN_H = 1400       # 量高时用的窗口高度，用于反推窗口与视口的差值

BODY_PAD_X = 52          # style.css 里 body 的左右内边距，收窄画布时要扣掉
FIT_MIN_W = 780          # 收窄下限：再窄短句会挤成一团
FIT_MAX_ZOOM = 1.30      # 树最多放大到 1.3 倍，再大就与总览字号失衡


# --------------------------------------------------------------------------- #
# 基础
# --------------------------------------------------------------------------- #

def esc(value) -> str:
    return _html.escape(str(value if value is not None else ""), quote=True)


def strip_tags(value: str) -> str:
    text = re.sub(r"<[^>]+>", "", str(value or ""))
    text = _html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def read_asset(name: str) -> str:
    with open(os.path.join(ASSET_DIR, name), "r", encoding="utf-8") as fh:
        return fh.read()


def find_browser() -> str:
    for env in ("CHROME_PATH", "WPS_CHROME", "PUPPETEER_EXECUTABLE_PATH", "EDGE_PATH"):
        p = os.environ.get(env)
        if p and os.path.isfile(p):
            return p

    home = os.path.expanduser("~")
    patterns = [
        os.path.join(home, "AppData", "Local", "ms-playwright", "chromium-*", "chrome-win64", "chrome.exe"),
        os.path.join(home, "AppData", "Local", "ms-playwright", "chromium-*", "chrome-win", "chrome.exe"),
        os.path.join(home, ".cache", "ms-playwright", "chromium-*", "chrome-linux", "chrome"),
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ]
    hits = []
    for pat in patterns:
        hits.extend(glob.glob(pat))
    if hits:
        return sorted(hits)[-1]

    fixed = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for p in fixed:
        if os.path.isfile(p):
            return p

    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
                 "chrome", "msedge", "microsoft-edge", "headless_shell"):
        p = shutil.which(name)
        if p:
            return p

    raise RuntimeError(
        "未找到可用的 Chrome / Edge / Chromium。\n"
        "请安装其一，或设置环境变量 CHROME_PATH 指向可执行文件。"
    )


# --------------------------------------------------------------------------- #
# HTML 组装
# --------------------------------------------------------------------------- #

def build_seg(seg: dict) -> str:
    text = seg.get("text", "")
    inner = f"<i>{esc(text)}</i>" if seg.get("em") else esc(text)
    lcls = "l lft" if seg.get("lft") else "l"
    note = f' title="{esc(seg["title"])}"' if seg.get("title") else ""
    return (f'<span class="s">{inner}'
            f'<span class="{lcls}"{note}>{esc(seg.get("label", ""))}</span>'
            f'<span class="t"></span></span>')


def build_node(node: dict) -> str:
    out = []
    no = str(node.get("no", "")).strip()
    badge = f'<span class="no">{esc(no)}</span>' if no else ""
    tabcls = "tab" if no else "tab plain"
    out.append(f'<div class="{tabcls}">{badge}<b>{esc(node.get("label", ""))}</b>'
               f'<em>{esc(node.get("note", ""))}</em></div>')

    for line in node.get("lines", []):
        segs = "".join(build_seg(s) for s in line)
        out.append(f'<div class="ln">{segs}</div>')

    for child in node.get("children", []):
        out.append(f'<div class="ch">{build_node(child)}</div>')

    return f'<div class="node">{"".join(out)}</div>'


def build_html(doc: dict, css: str, js: str, debug: bool = False,
               page_css: str = "") -> str:
    zones = doc.get("zones", {})
    hd = doc.get("header", {})
    body = []

    body.append(
        '<div class="hd"><h1>'
        f'{esc(hd.get("title", ""))}<span>{esc(hd.get("subtitle", ""))}</span></h1>'
        f'<div class="r">{esc(hd.get("right", "SENTENCE STRUCTURE"))}</div></div>'
    )

    if doc.get("overview"):
        body.append(f'<div class="zone"><b>{esc(zones.get("overview", "原　句"))}</b><s></s></div>')
        body.append(f'<p class="ov">{doc["overview"]}</p>')

    if doc.get("tree"):
        body.append(f'<div class="zone"><b>{esc(zones.get("tree", "逐层拆解"))}</b><s></s></div>')
        body.append('<div class="tree">' + "".join(build_node(n) for n in doc["tree"]) + '</div>')

    notes = doc.get("notes") or []
    if notes:
        rows = "<br>".join(f'<b>{esc(n.get("k", ""))}</b>{esc(n.get("v", ""))}' for n in notes)
        body.append(f'<div class="ft">{rows}</div>')

    cls = ' class="debug"' if debug else ""
    return (
        '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
        f'<style>\n{css}\n{page_css}\n</style>\n</head>\n<body{cls}>\n'
        + "\n".join(body)
        + f'\n<script>\n{js}\n</script>\n</body>\n</html>\n'
    )


# --------------------------------------------------------------------------- #
# 浏览器：量高 + 截图
# --------------------------------------------------------------------------- #

BASE_FLAGS = [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--disable-lcd-text",          # 灰度抗锯齿，避免边缘彩边
    "--font-render-hinting=none",  # 高倍图关闭字形微调，轮廓更干净
]


def _url(path: str) -> str:
    return "file:///" + os.path.abspath(path).replace("\\", "/")


def measure_height(browser: str, html_path: str, width: int) -> tuple[int, int, dict]:
    """返回 (内容高度, 视口高度, meta)。视口高度用于推算窗口与视口的差值。"""
    cmd = [browser] + BASE_FLAGS + [
        "--force-device-scale-factor=1",
        f"--window-size={width},{PROBE_WIN_H}",
        "--virtual-time-budget=3000",
        "--dump-dom",
        _url(html_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    dom = proc.stdout or ""
    m = re.search(r'data-h="(\d+)"', dom)
    v = re.search(r'data-vh="(\d+)"', dom)
    meta = {
        "dmax": (re.search(r'data-dmax="(\d+)"', dom) or [None, "?"])[1],
        "error": (re.search(r'data-error="([^"]*)"', dom) or [None, ""])[1],
        "cw": int((re.search(r'data-cw="(\d+)"', dom) or [None, "0"])[1] or 0),
        "tw": int((re.search(r'data-tw="(\d+)"', dom) or [None, "0"])[1] or 0),
        "hw": int((re.search(r'data-hw="(\d+)"', dom) or [None, "0"])[1] or 0),
    }
    if not m:
        raise RuntimeError(
            "量高失败：页面没有写回 data-h。\nSTDOUT 尾部:\n" + dom[-1200:]
            + "\nSTDERR 尾部:\n" + (proc.stderr or "")[-800:]
        )
    return int(m.group(1)), (int(v.group(1)) if v else PROBE_WIN_H), meta


def screenshot(browser: str, html_path: str, out_path: str,
               width: int, height: int, scale: int) -> None:
    """height 是窗口高度；截图结果的高度等于窗口高度，底部多余部分由 finalize 裁掉。"""
    if os.path.exists(out_path):
        os.remove(out_path)
    cmd = [browser] + BASE_FLAGS + [
        f"--force-device-scale-factor={scale}",
        f"--window-size={width},{height}",
        "--virtual-time-budget=3000",
        "--screenshot=" + os.path.abspath(out_path).replace("\\", "/"),
        _url(html_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if not os.path.exists(out_path):
        raise RuntimeError(
            "截图失败。\nSTDOUT:\n" + (proc.stdout or "")[-1200:]
            + "\nSTDERR:\n" + (proc.stderr or "")[-1200:]
        )


def finalize(path: str, target_w: int, target_h: int) -> tuple[int, int, bool]:
    """裁掉窗口底部多余白边并无损重压。返回 (宽, 高, 是否已裁切)。"""
    try:
        from PIL import Image
    except Exception:
        return (0, 0, False)
    im = Image.open(path)
    if im.height > target_h or im.width > target_w:
        im = im.crop((0, 0, min(target_w, im.width), min(target_h, im.height)))
    im.save(path, optimize=True)
    return im.width, im.height, True


# --------------------------------------------------------------------------- #
# PDF：矢量单页输出
# --------------------------------------------------------------------------- #

PAGE_EPS = 1   # 页高比内容多 1 CSS px，纯属防止 0.xx px 的舍入溢出多出一页

PRINT_RULE = """
/* ---- 打印专用：页面尺寸精确等于内容，零页边距 ----
   注意：只清 html/body 的 margin，绝不清 body 的 padding。
   body 的 40/52/28px 内边距是版面设计的一部分，清掉会让内容整体上移左移、
   且内容高度变矮（页底多出白边）。@page 的 margin:0 只是去掉浏览器页边距。 */
@page {{ size: {w}px {h}px; margin: 0; }}
@media print {{
  html, body {{ margin: 0 !important; }}
  html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
  /* 标签白底必须保留，否则其下方的下划线与引线会穿过文字 */
  .s .l, .tab .no, .mk {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
  .s .l {{ background: #fff !important; }}
  /* 单个节点尽量不跨页（正常情况本来就只有一页，此处只作保险） */
  .node, .ch {{ break-inside: avoid; page-break-inside: avoid; }}
}}
"""


def print_to_pdf(browser: str, html_path: str, pdf_path: str) -> None:
    """用 Chrome 的 --print-to-pdf 打印成单页 PDF（矢量，无页眉页脚）。"""
    if os.path.exists(pdf_path):
        os.remove(pdf_path)
    cmd = [browser] + BASE_FLAGS + [
        "--no-pdf-header-footer",          # 去掉日期 / URL / 页码
        "--virtual-time-budget=4000",
        "--print-to-pdf=" + os.path.abspath(pdf_path).replace("\\", "/"),
        _url(html_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if not os.path.exists(pdf_path):
        raise RuntimeError(
            "打印 PDF 失败。\nSTDOUT:\n" + (proc.stdout or "")[-1200:]
            + "\nSTDERR:\n" + (proc.stderr or "")[-1200:]
        )


def pdf_info(path: str) -> dict:
    """读出 PDF 页数与页面尺寸（pt / mm）。只解析 MediaBox，不引第三方库。"""
    with open(path, "rb") as fh:
        raw = fh.read()
    pages = len(re.findall(rb"/Type\s*/Page(?![s])", raw))
    m = re.search(rb"/MediaBox\s*\[\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)", raw)
    w_pt = h_pt = 0.0
    if m:
        x0, y0, x1, y1 = (float(m.group(i)) for i in (1, 2, 3, 4))
        w_pt, h_pt = abs(x1 - x0), abs(y1 - y0)
    return {
        "pages": pages,
        "pt": (w_pt, h_pt),
        "mm": (w_pt / 72 * 25.4, h_pt / 72 * 25.4),
        "bytes": len(raw),
    }


def fit_canvas_width(browser: str, doc: dict, css: str, js: str,
                     debug: bool = False, pad: int = 12,
                     zoom: float | None = None) -> dict:
    """按内容收紧画布，并把树适度放大，让树横向铺满页面，消除右侧大片空白。

    原理：树的每行是硬断的片段序列，宽度与 zoom 近似成正比；overview 与页脚是
    通栏文字，会跟着画布自动折行。于是只需在全宽下量一次，拿到两个数：
        tw0 —— 树的右边界（含左 padding）
        hw  —— 页眉两块并排所需的内容宽度
    之后全部可算，不必反复试探：

        z = min(FIT_MAX_ZOOM, (CANVAS_W - pad_x - pad) / tw0)   # 树能放大的上限
        W = max(tw0 * z, hw + 2 * pad_x) + pad_x + pad          # 画布只需这么宽

    这样短句会把画布收窄、同时树放大填满；长句自动降倍数以保证不越界。
    因为 z 与画布互相补偿，各页字号差异被压到很小（实测 1.20–1.25）。
    最后复测一次确认没越界，越界就按实测比例回调。

    zoom 显式给值时，跳过自动求值，全批统一用它（配合 --fit-zoom）。
    返回 {"width", "zoom", "tree", "header", "fitted", "reason"}。
    """
    blank = {"width": CANVAS_W, "zoom": 1.0, "fitted": False}
    tmpdir = tempfile.mkdtemp(prefix="ssd-fit-")
    try:
        html_path = os.path.join(tmpdir, "fit.html")

        def probe(width: int, z: float) -> dict:
            rule = f"body{{width:{width}px}}"
            if abs(z - 1.0) > 1e-6:
                rule += f":root{{--tree-zoom:{z:.4f}}}\n.tree{{zoom:{z:.4f}}}"
            with open(html_path, "w", encoding="utf-8") as fh:
                fh.write(build_html(doc, css, js, debug, page_css=rule))
            h, _vh, meta = measure_height(browser, html_path, width)
            meta["h"] = h
            return meta

        # ① 全宽、原始字号下量一次
        base = probe(CANVAS_W, 1.0)
        tw0 = base.get("tw") or 0
        hw = base.get("hw") or 0
        if not tw0:
            return dict(blank, reason="量不到树宽度")

        max_content = CANVAS_W - BODY_PAD_X - pad        # 内容区可用到的最右
        z = zoom if zoom is not None else min(FIT_MAX_ZOOM, max_content / tw0)
        z = max(1.0, z)

        def canvas_for(zz: float) -> int:
            need = max(tw0 * zz, hw + BODY_PAD_X * 2)
            return int(round(max(FIT_MIN_W, min(CANVAS_W, need + BODY_PAD_X + pad))))

        width = canvas_for(z)
        if width >= CANVAS_W - 4 and z <= 1.001:
            # 画布顶到上限、字号也没法放大，就是真的长句，保持原样
            return dict(blank, reason="内容已接近通栏", tree=tw0, header=hw)

        # ② 复测：实际宽度未必严格线性，越界就按比例回调倍数
        m = probe(width, z)
        tree = m.get("tw") or 0
        avail = width - BODY_PAD_X
        if tree > avail + 1 and tree > 0:
            z = max(1.0, round(z * avail / tree * 0.99, 3))
            width = canvas_for(z)
            m = probe(width, z)
            tree = m.get("tw") or 0
            avail = width - BODY_PAD_X
            if tree > avail + 1:                         # 仍然放不下，退回原始版式
                return dict(blank, reason="放大后仍溢出", tree=tw0, header=hw)

        return {"width": width, "zoom": z, "tree": tree,
                "header": m.get("hw") or hw, "fitted": True, "reason": ""}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def render_pdf_one(doc: dict, out_path: str, browser: str, debug: bool = False,
                   width: int = CANVAS_W, zoom: float = 1.0) -> dict:
    """渲染一张单页矢量 PDF。版式与同参数 PNG 完全一致，只是不做位图化。"""
    tmpdir = tempfile.mkdtemp(prefix="ssd-pdf-")
    try:
        html_path = os.path.join(tmpdir, "diagram.html")
        css = read_asset("style.css")
        js = read_asset("autolayout.js")

        # 画布宽度可能被 --fit-width 收紧过，body 宽度要跟着改
        base = f"body{{width:{width}px}}" if width != CANVAS_W else ""
        if abs(zoom - 1.0) > 1e-6:
            base += f":root{{--tree-zoom:{zoom:.4f}}}\n.tree{{zoom:{zoom:.4f}}}"

        # 第一遍：先量出内容高度，才知道页面该多高
        probe = build_html(doc, css, js, debug, page_css=base)
        with open(html_path, "w", encoding="utf-8") as fh:
            fh.write(probe)
        height, _vh, meta = measure_height(browser, html_path, width)

        # 第二遍：把 @page 尺寸钉到内容尺寸，再打印
        rule = base + PRINT_RULE.format(w=width, h=height + PAGE_EPS)
        html_text = build_html(doc, css, js, debug, page_css=rule)
        with open(html_path, "w", encoding="utf-8") as fh:
            fh.write(html_text)

        print_to_pdf(browser, html_path, out_path)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    info = pdf_info(out_path)
    return {
        "css": (width, height),
        "pages": info["pages"],
        "pt": info["pt"],
        "mm": info["mm"],
        "bytes": info["bytes"],
        "dmax": meta["dmax"],
        "error": meta["error"],
    }


def report_pdf(stats: dict, path: str, scale: int, title: str = "") -> None:
    """PDF 的等效 DPI：用「等比放大到 scale 倍」的说法对照 PNG 更直观。"""
    if title:
        print(f"【{title}】")
    print(f"画布 {stats['css'][0]}×{stats['css'][1]} CSS px  ·  标签最深档 {stats['dmax']}")
    print(f"页面 {stats['mm'][0]:.1f}×{stats['mm'][1]:.1f} mm  ·  "
          f"{stats['pages']} 页  ·  矢量（文字与线条可无损放大）")
    print(f"文件 {path}  ({stats['bytes']/1024/1024:.2f} MB)")


# --------------------------------------------------------------------------- #
# SVG 导出：以矢量 PDF 为源，只换容器，不重排版、不重采样
# --------------------------------------------------------------------------- #

_SVG_ROOT = re.compile(r"<svg\b[^>]*>", re.S)


def pdf_to_svg(pdf_path: str, svg_path: str, text_as_path: bool = True) -> dict:
    """把单页矢量 PDF 转成 SVG。

    物理尺寸用 mm 写进 width/height，viewBox 仍用 pt 坐标，于是：
      · 在浏览器 / 图上软件里按物理尺寸打开，和 PDF 一样大；
      · 无论放大多少倍都是重新光栅化，永远不会出现位图锯齿。
    """
    try:
        import pymupdf                                     # noqa: F401
    except ImportError:
        try:
            import fitz as pymupdf                          # noqa: F401
        except ImportError as exc:                          # pragma: no cover
            raise RuntimeError(
                "SVG 导出需要 PyMuPDF：pip install pymupdf"
            ) from exc

    import pymupdf

    doc = pymupdf.open(pdf_path)
    try:
        if doc.page_count != 1:
            raise RuntimeError(f"{os.path.basename(pdf_path)} 不是单页，无法转 SVG")
        page = doc[0]
        # 尺寸必须在 close() 之前取出来，否则 page 对象随文档一起失效
        w_pt, h_pt = page.rect.width, page.rect.height
        svg = page.get_svg_image(text_as_path=text_as_path)
    finally:
        doc.close()

    # 改写根标签：补物理尺寸与可访问标题，保留原 viewBox
    w_mm, h_mm = w_pt / 72 * 25.4, h_pt / 72 * 25.4
    m = _SVG_ROOT.search(svg)
    if not m:
        raise RuntimeError("PDF 转 SVG 失败：找不到 <svg> 根标签")
    root = m.group(0)
    root = re.sub(r'\swidth="[^"]*"', "", root)
    root = re.sub(r'\sheight="[^"]*"', "", root)
    root = root.replace(
        "<svg",
        f'<svg width="{w_mm:.3f}mm" height="{h_mm:.3f}mm"',
        1,
    )
    svg = svg[:m.start()] + root + svg[m.end():]

    with open(svg_path, "w", encoding="utf-8") as fh:
        fh.write(svg)

    raw = os.path.getsize(svg_path)
    return {"bytes": raw, "mm": (w_mm, h_mm), "text_as_path": text_as_path}


def report_svg(stats: dict, path: str) -> None:
    kind = "文字已转轮廓" if stats["text_as_path"] else "保留 <text> 元素"
    print(f"SVG  {stats['mm'][0]:.1f}×{stats['mm'][1]:.1f} mm  ·  {kind}  ·  "
          f"无限缩放不失真")
    print(f"文件 {path}  ({stats['bytes']/1024:.0f} KB)")


# --------------------------------------------------------------------------- #
# PDF：多页合并
# --------------------------------------------------------------------------- #

def merge_pdfs(paths: list, out_path: str, title: str = "", labels: list = None) -> dict:
    """把多个单页 PDF 按给定顺序合成一份多页 PDF，并给每页写书签。

    不能直接拼接字节：PDF 的对象编号、xref 偏移、字体资源都是各自独立的，
    串接后必然打不开或文字错乱。这里用 PyMuPDF 逐个 insert_pdf，
    由它负责重编号，各页保留自己的 MediaBox（故每页高度可以不同）。
    """
    try:
        import pymupdf
    except ImportError:
        try:
            import fitz as pymupdf                       # 旧版只有 fitz 这个名字
        except ImportError:
            raise RuntimeError("合并多页 PDF 需要 PyMuPDF，请先 pip install pymupdf")

    dst = pymupdf.open()
    toc = []
    try:
        for i, p in enumerate(paths):
            src = pymupdf.open(p)
            start = dst.page_count
            dst.insert_pdf(src)
            lab = (labels[i] if labels and i < len(labels) and labels[i]
                   else os.path.splitext(os.path.basename(p))[0])
            toc.append([1, lab, start + 1])
            src.close()

        dst.set_toc(toc)
        dst.set_metadata({
            "title": title or "语法结构拆分图",
            "producer": "sentence-structure-diagram",
            "creator": "sentence-structure-diagram (Chrome print-to-pdf + PyMuPDF merge)",
        })
        dst.save(out_path, garbage=4, deflate=True)
    finally:
        dst.close()

    info = pdf_info(out_path)
    return {"pages": info["pages"], "mm": info["mm"], "bytes": info["bytes"],
            "sources": len(paths)}


def manifest_labels(src_dir: str) -> dict:
    """读同目录 manifest.csv，返回 {文件名主干: 书签文字}。用于 --merge-only 带上句子摘要。"""
    path = os.path.join(src_dir, "manifest.csv")
    if not os.path.exists(path):
        return {}
    out = {}
    try:
        with open(path, "r", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                idx = (row.get("序号") or "").strip()
                sent = (row.get("句子") or "").strip()
                for name in (row.get("文件名") or "").split(" + "):
                    stem = os.path.splitext(name.strip())[0]
                    if stem:
                        out[stem] = f"{idx} {sent}" if idx else sent
    except Exception:                                            # noqa: BLE001
        return {}
    return out


def resolve_merge_target(args, outdir: str, prefix: str) -> str:
    if args.merge_out:
        return os.path.abspath(args.merge_out)
    return os.path.join(outdir, f"{prefix}-合集.pdf")


def merge_collection(args, outdir: str, prefix: str, rows: list) -> dict:
    """run_batch 的收尾：把刚出的 PDF 合成合集，回写清单信息。

    deliver="merged" 时（用户只要一份合并件），合成后删掉单张 PDF，
    不把中间文件留给用户；deliver="both" 则全部保留。
    返回合集信息字典（页数/尺寸/体积/路径），供 write_manifest 写进清单。
    """
    pdfs, labels, owners = [], [], []
    for r in rows:
        if r.get("status") != "ok" or not r.get("pdf_file"):
            continue
        pdfs.append(os.path.join(outdir, r["pdf_file"]))
        labels.append(f"{r['index']} {r['sentence'][:46]}")
        owners.append(r)
    if not pdfs:
        return {}

    out = resolve_merge_target(args, outdir, prefix)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    st = merge_pdfs(pdfs, out, title=f"{prefix} · 共 {len(pdfs)} 句", labels=labels)
    print(f"\n合集 {os.path.basename(out)}  {st['pages']} 页 · "
          f"{len(pdfs)} 句 · 宽 {st['mm'][0]:.1f} mm · "
          f"{st['bytes']/1024/1024:.2f} MB · 带书签")
    print(f"     {out}")
    if st["pages"] != len(pdfs):
        print(f"⚠ 合集页数 {st['pages']} 与句数 {len(pdfs)} 不一致，请检查是否有 PDF 非单页")

    # 只要一份合并件：删掉刚生成的单张 PDF，并把清单里的痕迹一并抹掉
    if getattr(args, "deliver", "files") == "merged":
        for p in pdfs:
            try:
                os.remove(p)
            except OSError:
                pass
        for r in owners:
            name = r["pdf_file"]
            r["pdf_file"] = ""
            r["file"] = " + ".join(x for x in r["file"].split(" + ") if x != name) or "（见合集）"
        print(f"     已按 --deliver merged 清掉 {len(pdfs)} 份单页 PDF，只留合集")

    return {"name": os.path.basename(out), "path": out, "pages": st["pages"],
            "mm": st["mm"], "bytes": st["bytes"], "count": len(pdfs)}


# --------------------------------------------------------------------------- #
# 内容体检
# --------------------------------------------------------------------------- #

def validate(doc: dict) -> list:
    """返回可读的告警列表；不阻断渲染，只提示容易出问题的地方。"""
    warns = []

    def walk(node, path):
        lab = node.get("label") or "?"
        cur = f"{path}/{lab}" if path else lab
        if not node.get("lines"):
            warns.append(f"{cur}：没有 lines")
        for i, line in enumerate(node.get("lines") or [], 1):
            if len(line) > 6:
                warns.append(f"{cur} 第{i}行 {len(line)} 个片段 → 建议 ≤6，否则标签容易重叠")
            if not line:
                warns.append(f"{cur} 第{i}行是空的")
            for seg in line:
                if not str(seg.get("text", "")).strip():
                    warns.append(f"{cur} 第{i}行有空片段")
                if not str(seg.get("label", "")).strip():
                    warns.append(f"{cur} 第{i}行的「{seg.get('text', '')}」缺少 label")
        for ch in node.get("children") or []:
            walk(ch, cur)

    for n in doc.get("tree") or []:
        walk(n, "")
    if not doc.get("tree"):
        warns.append("顶层没有 tree")
    return warns


# --------------------------------------------------------------------------- #
# 单张渲染
# --------------------------------------------------------------------------- #

def render_one(doc: dict, out_path: str, browser: str, scale: int,
               debug: bool = False, keep_html: str | None = None,
               width: int = CANVAS_W, zoom: float = 1.0) -> dict:
    """渲染一张图，返回统计信息；失败时抛异常。"""
    base = f"body{{width:{width}px}}" if width != CANVAS_W else ""
    if abs(zoom - 1.0) > 1e-6:
        base += f":root{{--tree-zoom:{zoom:.4f}}}\n.tree{{zoom:{zoom:.4f}}}"
    html_text = build_html(doc, read_asset("style.css"), read_asset("autolayout.js"),
                           debug, page_css=base)

    tmpdir = tempfile.mkdtemp(prefix="ssd-")
    try:
        html_path = os.path.join(tmpdir, "diagram.html")
        with open(html_path, "w", encoding="utf-8") as fh:
            fh.write(html_text)
        if keep_html:
            shutil.copyfile(html_path, os.path.abspath(keep_html))

        height, vh, meta = measure_height(browser, html_path, width)
        # 窗口高度 ≠ 视口高度（本机实测差 96px），窗口必须给足，否则页面被截断；
        # 多出来的底部空白由 finalize 按内容高度裁掉。
        delta = max(0, PROBE_WIN_H - vh)
        screenshot(browser, html_path, out_path, width, height + delta + 40, scale)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    w, h, cropped = finalize(out_path, width * scale, height * scale)
    return {
        "css": (width, height),
        "px": (w or width * scale, h or (height + delta + 40) * scale),
        "bytes": os.path.getsize(out_path),
        "dmax": meta["dmax"],
        "error": meta["error"],
        "cropped": cropped,
        "delta": delta,
    }


def report(stats: dict, path: str, scale: int, dpi_mm: float, title: str = "") -> None:
    dpi = stats["px"][0] / (dpi_mm / 25.4)
    if title:
        print(f"【{title}】")
    print(f"画布 {stats['css'][0]}×{stats['css'][1]} CSS px  ·  倍率 {scale}x  ·  标签最深档 {stats['dmax']}")
    print(f"输出 {stats['px'][0]}×{stats['px'][1]} px  ·  按 {dpi_mm:g}mm 宽打印约 {dpi:.0f} DPI")
    print(f"文件 {path}  ({stats['bytes']/1024/1024:.2f} MB)")
    if stats["error"]:
        print("⚠ 页面脚本报错：" + stats["error"])
    if not stats["cropped"]:
        print(f"⚠ 未安装 Pillow：图底会残留约 {stats.get('delta', 0)} px 空白（窗口与视口之差），"
              "建议 pip install Pillow 以自动裁掉")


# --------------------------------------------------------------------------- #
# 批量：命名、清单
# --------------------------------------------------------------------------- #

def safe_name(text: str, fallback: str = "sentence") -> str:
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", str(text or "")).strip()
    s = re.sub(r"\s+", "-", s)
    return s or fallback


def natural_key(name: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]


def collect_batch(args) -> tuple[list, str]:
    """返回 (items, 批次名)。"""
    if args.batch:
        with open(args.batch, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, list):
            items, name = data, os.path.splitext(os.path.basename(args.batch))[0]
        else:
            items = data.get("items") or []
            name = data.get("name") or os.path.splitext(os.path.basename(args.batch))[0]
        if not items:
            raise SystemExit("批处理文件里没有 items。")
        return items, name

    files = sorted(glob.glob(os.path.join(args.dir, "*.json")), key=natural_key)
    if not files:
        raise SystemExit(f"{args.dir} 里没有 .json 文件。")
    items = []
    for f in files:
        with open(f, "r", encoding="utf-8") as fh:
            doc = json.load(fh)
        doc["_file"] = os.path.basename(f)
        items.append(doc)
    return items, os.path.basename(os.path.normpath(args.dir))


def pad_disp(text: str, width: int) -> str:
    """按显示宽度补空格（中文算两格）。"""
    w = sum(2 if ord(c) > 0x2E80 else 1 for c in text)
    return text + " " * max(0, width - w)


def write_manifest(outdir: str, rows: list, name: str, scale: int, fmt: str = "png",
                   deliver: str = "files", merged: dict = None) -> None:
    csv_path = os.path.join(outdir, "manifest.csv")
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["序号", "文件名", "尺寸", "倍率", "体积KB", "状态", "句子"])
        for r in rows:
            w.writerow([r["index"], r["file"], r["size"], f"{scale}x",
                        f"{r['kb']:.0f}", r["status"], r["sentence"]])

    md_path = os.path.join(outdir, "index.md")
    with open(md_path, "w", encoding="utf-8") as fh:
        fh.write(f"# 批量产出 · {name}\n\n")
        if VER_INFO.get("version"):
            fh.write(f"> skill `sentence-structure-diagram` **v{VER_INFO['version']}** · "
                     f"最后更新 {VER_INFO['updated_at']} · 本次渲染 {VER_INFO['checked_at']}\n\n")
        dv_text = {"files": "分别导出为多个文件",
                   "merged": "合并成一份（多页 PDF 合集）",
                   "both": "两者都要（单张文件 + 合集）"}.get(deliver, deliver)
        fh.write(f"共 {len(rows)} 句，导出格式 {fmt}，导出方式：{dv_text}。"
                 f"文件名中的序号即句子在批次中的顺序。\n\n")
        fh.write("| 序号 | 文件 | 尺寸 | 句子 |\n| --- | --- | --- | --- |\n")
        for r in rows:
            sent = r["sentence"].replace("|", "\\|")
            fh.write(f"| {r['index']} | `{r['file']}` | {r['size']} | {sent} |\n")
        if merged:
            fh.write(f"\n## 合集\n\n`{merged['name']}` — "
                     f"上述 {merged['pages']} 句合成一份多页 PDF，每句一页、带书签，"
                     f"宽 {merged['mm'][0]:.1f} mm，页高随各句内容，"
                     f"{merged['bytes']/1024/1024:.2f} MB。\n")
            if deliver == "merged":
                fh.write("\n按「合并成一份」交付：单页 PDF 已清理，"
                         "只保留上面这一份合集；上表序号仅供对照句子顺序。\n")

    print(f"清单 {csv_path}")
    print(f"目录 {md_path}")


def run_batch(args, browser: str) -> int:
    items, name = collect_batch(args)
    outdir = os.path.abspath(args.outdir)
    os.makedirs(outdir, exist_ok=True)

    prefix = safe_name(args.prefix or name)
    start = args.start
    total = len(items)
    pad = args.pad or max(2, len(str(start + total - 1)))
    want_png = args.format in ("png", "both", "all")
    want_pdf = args.format in ("pdf", "both", "all")
    want_svg = args.format in ("svg", "all")
    # SVG 以矢量 PDF 为源；只要想出 SVG 就必须先有 PDF
    if want_svg and not want_pdf:
        want_pdf = True

    # 只出 SVG 且不合并时，PDF 只是转换用的中间件：转完即删，别在输出目录留一份
    deliver = getattr(args, "deliver", "files")
    pdf_is_temp = (args.format == "svg" and deliver == "files")

    rows = []
    failed = 0

    # 先逐句测出画布宽度与放大倍数。
    # 放大倍数全批统一取「各句上限的最小值」——否则同一份讲义里字号忽大忽小；
    # 画布宽度仍逐句自适应，因为每页都是独立的单页图，宽窄不同无妨。
    fits: list = []
    gzoom = 1.0
    if args.fit_width:
        print("按内容测量各页画布…")
        css_txt, js_txt = read_asset("style.css"), read_asset("autolayout.js")
        fits = [fit_canvas_width(browser, it, css_txt, js_txt, args.debug, args.fit_pad)
                for it in items]
        fitted = [f for f in fits if f["fitted"]]
        if fitted:
            gzoom = min(f["zoom"] for f in fitted)
            # 用统一倍数重算各页画布，避免某页按自己的大倍数撑得比统一倍数更宽
            fits = [fit_canvas_width(browser, it, css_txt, js_txt,
                                     args.debug, args.fit_pad, zoom=gzoom)
                    for it in items]
            ws = sorted(f["width"] for f in fits)
            print(f"  画布 {ws[0]}–{ws[-1]} px（逐句自适应）· 树统一放大 ×{gzoom:.2f}")

    for i, item in enumerate(items):
        idx = start + i
        slug = item.get("slug") if isinstance(item, dict) else None
        stem = f"{prefix}-{idx:0{pad}d}" + (f"-{safe_name(slug)}" if slug else "")
        png_path = os.path.join(outdir, stem + ".png")
        pdf_path = os.path.join(outdir, stem + ".pdf")
        svg_path = os.path.join(outdir, stem + ".svg")

        sentence = strip_tags(item.get("source") or item.get("overview") or "")
        if len(sentence) <= 64:
            short = sentence
        else:
            cut = sentence[:64].rsplit(" ", 1)[0].rstrip(",;:")
            short = cut + " …"

        try:
            sizes, names, kb, note = [], [], 0.0, ""
            # 画布宽度逐句自适应；放大倍数全批统一，保证字号一致
            width, zoom = CANVAS_W, 1.0
            if args.fit_width and i < len(fits):
                width, zoom = fits[i]["width"], gzoom
            if want_png:
                st = render_one(item, png_path, browser, args.scale, args.debug,
                                width=width, zoom=zoom)
                sizes.append(f"{st['px'][0]}×{st['px'][1]}")
                names.append(os.path.basename(png_path))
                kb += st["bytes"] / 1024
                if st["error"]:
                    note += " ⚠脚本报错"
            if want_pdf:
                # 只出 SVG 时 PDF 只是转换中间件，转完即删，不留在输出目录
                pdf_target = (os.path.join(outdir, f".tmp-svg-src-{stem}.pdf")
                              if pdf_is_temp else pdf_path)
                st = render_pdf_one(item, pdf_target, browser, args.debug,
                                    width=width, zoom=zoom)
                sizes.append(f"{st['mm'][0]:.0f}×{st['mm'][1]:.0f}mm/{st['pages']}页")
                if not pdf_is_temp:
                    names.append(os.path.basename(pdf_path))
                    kb += st["bytes"] / 1024
                if st["pages"] > 1:
                    note += f" ⚠{st['pages']}页"
                if st["error"]:
                    note += " ⚠脚本报错"
            if want_svg:
                st = pdf_to_svg(pdf_target, svg_path, text_as_path=not args.svg_text)
                sizes.append(f"{st['bytes']/1024:.0f}KB矢量")
                names.append(os.path.basename(svg_path))
                kb += st["bytes"] / 1024
                if pdf_is_temp:
                    try:
                        os.remove(pdf_target)
                    except OSError:
                        pass

            rows.append({"index": f"{idx:0{pad}d}", "file": " + ".join(names),
                         "size": " / ".join(sizes), "kb": kb,
                         "pdf_file": os.path.basename(pdf_path)
                         if (want_pdf and not pdf_is_temp) else "",
                         "status": "ok" + note, "sentence": short})
            print(f"[{i+1}/{total}] {' + '.join(names)}  {' / '.join(sizes)}  "
                  f"{kb/1024:.2f} MB{note}")
            for w in validate(item):
                print("        ⚠ " + w)
            if item.get("_file"):
                print(f"        ← {item['_file']}")
        except Exception as exc:                                   # noqa: BLE001
            failed += 1
            rows.append({"index": f"{idx:0{pad}d}", "file": stem, "size": "-",
                         "kb": 0.0, "status": f"失败：{str(exc)[:60]}", "sentence": short})
            print(f"[{i+1}/{total}] {stem}  ✗ 失败：{exc}")

    dpi = CANVAS_W * args.scale / (args.dpi_width_mm / 25.4)
    parts = []
    if want_png:
        parts.append(f"PNG {args.scale}x（约 {dpi:.0f} DPI）")
    if want_pdf and not pdf_is_temp:
        parts.append("矢量 PDF")
    if want_svg:
        parts.append("矢量 SVG")
    extra = " + ".join(parts) or "无"
    deliver = getattr(args, "deliver", "files")
    dv_label = {"files": "分别导出为多个文件",
                "merged": "合并成一份多页 PDF",
                "both": "单张文件 + 一份合集"}.get(deliver, deliver)
    print()
    print(f"批次「{name}」共 {total} 句 · 前缀「{prefix}」· 位宽 {pad} 位 · "
          f"{extra} · 导出方式：{dv_label} · 输出目录 {outdir}")

    # 先合并（merged 会清掉单页 PDF），再写清单，清单才不会指向已删除的文件
    merged_info = {}
    if args.merge and want_pdf and not failed:
        merged_info = merge_collection(args, outdir, prefix, rows)
    elif args.merge and not want_pdf:
        print("\n⚠ --merge 需要同时出 PDF，已忽略（可加 --format pdf 或 both）")

    if not args.no_manifest:
        write_manifest(outdir, rows, name, args.scale, args.format,
                       getattr(args, "deliver", "files"), merged_info)

    if failed:
        print(f"\n✗ {failed} 项失败，其余已按顺序产出。")
        return 1
    print("\n✓ 全部完成，文件序号与句子顺序一一对应。")
    return 0


# --------------------------------------------------------------------------- #
# 交付前两问（格式 / 导出方式）
# --------------------------------------------------------------------------- #

# 问 1：导出格式。default 标 * 的是推荐项，写成 svg —— 矢量、可二次编辑、放大不糊。
FORMAT_OPTIONS = [
    ("svg",  "SVG",   "矢量，文字已转轮廓；网页嵌入、无损放大、交给别人二次编辑都行", True),
    ("pdf",  "PDF",   "矢量单页，物理尺寸 A4 横向；打印、归档、放进讲义", False),
    ("png",  "PNG",   "3 倍位图（3720 px 宽，约 318 DPI）；微信、Word、PPT 直接贴", False),
    ("both", "PNG+PDF", "既要贴图又要打印件", False),
    ("all",  "全部三种", "不确定用途，一次备齐 png + pdf + svg", False),
]

# 问 2：导出方式。default 标 * 的是建议值 —— 多句时给一份合集最省事，单句时合并无意义。
DELIVER_OPTIONS = [
    ("files",  "分别导出为多个文件", "每句一套独立文件，按序号命名，便于单张取用", False),
    ("merged", "合并成一份导出",     "多页 PDF 合集，每句一页、带书签；多句时最省事", True),
    ("both",   "两者都要",           "既留单张文件，又给一份可直接翻阅的合集", False),
]


def _disp_width(text: str) -> int:
    """显示宽度：中日韩字符占 2 格，其余占 1 格。"""
    return sum(2 if ord(c) > 0x2E7F else 1 for c in text)


def _pad_label(text: str, width: int = 12) -> str:
    """按显示宽度补空格：中日韩字符占 2 格，避免中文标签把说明文字挤歪。"""
    return text + " " * max(0, width - _disp_width(text))


def _print_options(options: list, title: str, hint: str,
                   current: str = None) -> None:
    print(f"\n{title}")
    # 列宽取本组最长标签，否则「合并成一份导出」(16 格) 会盖过 12 格基准线、说明文字对不齐
    width = max(_disp_width(label) for _, label, _, _ in options) + 2
    for i, (key, label, desc, rec) in enumerate(options, 1):
        mark = ""
        if current and key == current:
            mark = "  ← 默认推荐" if rec else "  ← 当前选择"
        elif not current and rec:
            mark = "  ← 默认推荐"
        print(f"  {i}. {_pad_label(label, width)} {desc}{mark}")
        print(f"      --{hint} {key}")
    default = current or next((o[0] for o in options if o[3]), options[0][0])
    print(f"  默认：{default}（直接回车即取此项）")


def print_delivery_card(multi: bool = True,
                        cur_format: str = None, cur_deliver: str = None) -> None:
    """打印两问的完整选项与默认推荐值。供人看，也供代理照抄成参数。"""
    fm = cur_format or next(o[0] for o in FORMAT_OPTIONS if o[3])
    dv = ("files" if not multi
          else (cur_deliver or next(o[0] for o in DELIVER_OPTIONS if o[3])))
    print("\n" + "─" * 66)
    print("交付前请确认两件事（各选项及默认推荐如下）")
    print("─" * 66)
    _print_options(FORMAT_OPTIONS, "问 1／需要导出什么格式？", "format", fm)
    if multi:
        _print_options(DELIVER_OPTIONS, "问 2／导出方式是哪种？", "deliver", dv)
    else:
        print("\n问 2／导出方式：单句无需合并，仅「分别导出为多个文件」可用（--deliver files）")
    print("\n把答案写成参数重跑，例如：")
    tail = " --merge" if (multi and dv != "files") else ""
    print(f"  --format {fm} --deliver {dv}{tail}")
    print("─" * 66)


def _ask_choice(options: list, title: str, default: str = None) -> str:
    """在终端里逐项提问并读入回答；非 TTY 时直接返回 default。"""
    if default not in [o[0] for o in options]:
        default = next((o[0] for o in options if o[3]), options[0][0])
    if not sys.stdin or not sys.stdin.isatty():
        print(f"{title} → 非交互环境，取 {default}")
        return default
    print(f"\n{title}")
    width = max(_disp_width(label) for _, label, _, _ in options) + 2
    for i, (key, label, desc, rec) in enumerate(options, 1):
        mark = "  ← 默认推荐" if key == default else ""
        print(f"  {i}. {_pad_label(label, width)} {desc}{mark}")
    try:
        ans = input(f"输入序号或名称，直接回车取 {default}：").strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return default
    if not ans:
        return default
    for i, (key, label, _d, _r) in enumerate(options, 1):
        if ans == str(i) or ans == key or ans == label.lower():
            return key
    print(f"  （未识别「{ans}」，取 {default}）")
    return default


def ask_delivery(multi: bool, cur_format: str = None,
                 cur_deliver: str = None) -> tuple:
    """执行两问。已有显式参数时，用它当默认值，避免把用户的选择覆盖掉。"""
    print_delivery_card(multi, cur_format, cur_deliver)
    fmt = _ask_choice(FORMAT_OPTIONS, "问 1／需要导出什么格式？", cur_format)
    dv = (_ask_choice(DELIVER_OPTIONS, "问 2／导出方式是哪种？", cur_deliver)
          if multi else "files")
    print(f"\n已选：格式 {fmt} · 方式 {dv}")
    return fmt, dv


# --------------------------------------------------------------------------- #
# 版本核对（每次运行自动读取 skill 更新时间，变化则递增版本号）
# --------------------------------------------------------------------------- #

VERSION_FILE = "VERSION.json"
VERSION_SCHEMA = 1
# 不参与版本核对：缓存、VCS、以及示例/批量的产出目录（否则每跑一次示例就会误判为 skill 变了）
VERSION_SKIP_DIRS = {"__pycache__", ".git", ".idea", ".vscode", "node_modules",
                     ".venv", "venv", "out", "batch-out", "exp", "贴图-无插画"}
VERSION_SKIP_FILES = {".DS_Store", "Thumbs.db", "desktop.ini",
                      "CHANGELOG.md"}  # 人类可读版本历史不参与内容签名（补写条目不应触发递增）
VERSION_TRACK_EXT = {".md", ".py", ".js", ".css", ".json", ".txt",
                     ".html", ".yml", ".yaml"}

# 本次运行核对出的版本信息，供 write_manifest 写进 index.md
VER_INFO = {}


def _fmt_ts(ts: float) -> str:
    """时间戳 → 'YYYY-MM-DD HH:MM:SS'（本地时区，精确到秒）。"""
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts))


def _file_sig(path: str) -> dict:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    st = os.stat(path)
    return {"mtime": _fmt_ts(st.st_mtime), "mtime_ts": st.st_mtime,
            "size": st.st_size, "sha256": h.hexdigest()[:16]}


def scan_skill_files(root: str) -> dict:
    """扫 skill 内容文件 → {相对路径: {mtime, size, sha256}}。VERSION.json 自身不算。"""
    out = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in VERSION_SKIP_DIRS]
        for fn in filenames:
            if fn in VERSION_SKIP_FILES or fn == VERSION_FILE:
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext and ext not in VERSION_TRACK_EXT:
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            try:
                out[rel] = _file_sig(full)
            except OSError:
                continue
    return out


def _diff_files(old: dict, new: dict) -> tuple:
    added = sorted(set(new) - set(old))
    removed = sorted(set(old) - set(new))
    modified = sorted(k for k in set(old) & set(new)
                      if old[k].get("sha256") != new[k].get("sha256")
                      or old[k].get("size") != new[k].get("size"))
    touched = sorted(k for k in set(old) & set(new)
                     if old[k].get("sha256") == new[k].get("sha256")
                     and old[k].get("mtime") != new[k].get("mtime"))
    return added, removed, modified, touched


def _read_skill_name(skill_md: str) -> str:
    try:
        with open(skill_md, "r", encoding="utf-8") as fh:
            head = fh.read(4000)
    except OSError:
        return ""
    m = re.search(r"^name:\s*(\S+)", head, re.M)
    return m.group(1) if m else ""


def _sync_skill_md_version(skill_md: str, version: str) -> bool:
    """把版本号写进 SKILL.md 的 frontmatter（有则替换、无则插在 name 之后）。

    返回是否真的改了文件。改完必须重新扫描基线 —— 否则这次改写本身
    会被下一轮判成「SKILL.md 变了」，版本号就会每跑一次自动涨一格。
    """
    try:
        with open(skill_md, "r", encoding="utf-8") as fh:
            text = fh.read()
    except OSError:
        return False
    if not text.startswith("---"):
        return False
    end = text.find("\n---", 3)
    if end < 0:
        return False
    head, body = text[:end], text[end:]
    if re.search(rf"^version:\s*{re.escape(version)}\s*$", head, re.M):
        return False
    if re.search(r"^version:.*$", head, re.M):
        head = re.sub(r"^version:.*$", f"version: {version}", head, count=1, flags=re.M)
    else:
        m = re.search(r"^name:.*$", head, re.M)
        if m:
            head = head[:m.end()] + f"\nversion: {version}" + head[m.end():]
        else:
            head = head.rstrip("\n") + f"\nversion: {version}"
    try:
        with open(skill_md, "w", encoding="utf-8", newline="") as fh:
            fh.write(head + body)
    except OSError:
        return False
    return True


def _bump(ver: str, kind: str) -> str:
    try:
        a, b, c = (list(map(int, ver.split("."))) + [0, 0, 0])[:3]
    except (ValueError, AttributeError):
        a, b, c = 1, 0, 0
    if kind == "major":
        return f"{a + 1}.0.0"
    if kind == "minor":
        return f"{a}.{b + 1}.0"
    return f"{a}.{b}.{c + 1}"


def _classify(added: list, removed: list, modified: list,
              old_name: str, new_name: str) -> tuple:
    """判断该递增哪一位，返回 (kind, reason)。"""
    if old_name and new_name and old_name != new_name:
        return "major", f"skill 名称由 {old_name} 改为 {new_name}"
    if added or removed:
        bits = []
        if added:
            bits.append(f"新增 {len(added)} 个文件")
        if removed:
            bits.append(f"删除 {len(removed)} 个文件")
        return "minor", "、".join(bits)
    if any(k == "SKILL.md" or k.startswith("references/") for k in modified):
        hit = [k for k in modified if k == "SKILL.md" or k.startswith("references/")]
        return "minor", "改动说明书/规范：" + "、".join(hit)
    return "patch", "仅改动实现文件：" + "、".join(modified)


def load_version(path: str) -> dict:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            return data
    except (OSError, ValueError):
        pass
    return {}


def save_version(path: str, data: dict) -> None:
    """原子写：先写临时文件再 os.replace，避免中途被打断留下半份 JSON。"""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, path)


def check_skill_version(root: str, mode: str = "auto",
                        quiet: bool = False) -> dict:
    """读取 skill 最后更新时间并记录；内容或文件集变化时递增版本号。

    mode: auto（按改动类型判断）/ none（只记录不递增）/ patch / minor / major
    """
    global VER_INFO
    path = os.path.join(root, VERSION_FILE)
    files = scan_skill_files(root)
    latest = max((f["mtime_ts"] for f in files.values()), default=time.time())
    updated_at = _fmt_ts(latest)
    now = _fmt_ts(time.time())
    name = _read_skill_name(os.path.join(root, "SKILL.md"))

    data = load_version(path)
    first_time = not data.get("files")
    old_files = data.get("files") or {}
    added, removed, modified, touched = _diff_files(old_files, files)

    if first_time:
        version = data.get("version") or "1.0.0"
        kind, reason, bumped = "init", "首次建立版本基线", False
    else:
        version = data.get("version") or "1.0.0"
        changed = bool(added or removed or modified)
        if not changed:
            kind, reason, bumped = "none", "内容未变化", False
        else:
            auto_kind, reason = _classify(added, removed, modified,
                                          data.get("skill_name", ""), name)
            kind = auto_kind if mode == "auto" else mode
            if kind == "none":
                bumped = False
                reason += "（按 --version-bump none 只记录不递增）"
            else:
                new_ver = _bump(version, kind)
                bumped = new_ver != version
                version = new_ver

    history = data.get("history") or []
    # 历史只记「版本事件」：首次基线、真正递增、或被 none 模式压住的变更。
    # 纯 touch（hash 未变）不写历史 —— 否则同一版本号下会堆出一串无意义的记录。
    if first_time or bumped or (kind == "none" and (added or removed or modified)):
        history.append({
            "version": version, "updated_at": updated_at, "recorded_at": now,
            "bump": kind, "reason": reason,
            "changed": (["新增 " + x for x in added] + ["删除 " + x for x in removed]
                        + ["修改 " + x for x in modified]
                        + (["仅时间戳变化 " + x for x in touched]
                           if not (added or removed or modified) else [])),
        })
        history = history[-60:]

    data = {"schema": VERSION_SCHEMA, "skill": name or data.get("skill", ""),
            "version": version, "updated_at": updated_at,
            "checked_at": now, "skill_name": name,
            "files": files, "history": history}

    # 把版本号回写进 SKILL.md 的 frontmatter，让人在文件里就能看到当前版本。
    # 回写会改动 SKILL.md，所以必须重扫、只刷新它的签名，版本号与历史都保持不变。
    md_path = os.path.join(root, "SKILL.md")
    if _sync_skill_md_version(md_path, version):
        refreshed = _file_sig(md_path)
        files["SKILL.md"] = refreshed
        data["files"] = files
        # frontmatter 变化会推高「最后更新」时间；仍是同一次改动，不再触发递增
        newer = max(f["mtime_ts"] for f in files.values())
        updated_at = _fmt_ts(newer)
        data["updated_at"] = updated_at
        if history:
            history[-1]["updated_at"] = updated_at

    try:
        save_version(path, data)
        saved = True
    except OSError as exc:
        saved = False
        print(f"⚠ 版本记录写不进去（{exc.strerror or exc}），本次仅在输出中标注版本")

    VER_INFO = {"version": version, "updated_at": updated_at,
                "checked_at": now, "saved": saved,
                "bump": kind, "reason": reason, "changed": bool(added or removed or modified)}

    if not quiet:
        changed = bool(added or removed or modified)
        # 「未变更」只在内容真的没变时说；内容变了但按 none 不递增，要另外讲清楚
        tail = "（内容未变更）" if (not first_time and not changed) else ""
        print(f"版本 v{version} · skill 最后更新 {updated_at}{tail}")
        if first_time:
            print(f"      首次建立版本基线（记录 {len(files)} 个文件），后续改动自动递增")
        elif bumped:
            print(f"      检测到变更 → v{version}（{kind}：{reason}）")
        elif changed:
            print(f"      检测到变更但未递增版本（{reason}）；基线已同步，下次改动照常递增")
        elif touched:
            print(f"      仅时间戳变化、内容未变，未递增版本（{', '.join(touched[:4])}）")
    return VER_INFO


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #

def main() -> None:
    ap = argparse.ArgumentParser(description="语法结构拆分图渲染器")
    ap.add_argument("content", nargs="?", help="单句内容 JSON 路径")
    ap.add_argument("-o", "--out", help="单句输出路径（扩展名决定格式，或用 --format）")
    ap.add_argument("--format", choices=["png", "pdf", "svg", "both", "all"], default=None,
                    help="导出格式：png（默认）/ pdf（矢量单页）/ svg（矢量，由 PDF 转换）"
                         "/ both（png+pdf）/ all（png+pdf+svg）")
    ap.add_argument("--svg-text", action="store_true",
                    help="SVG 保留 <text> 元素而非转轮廓（体积小，但依赖本机有同名字体）")
    ap.add_argument("--batch", help="批量：一个 JSON，含 items 数组")
    ap.add_argument("--dir", help="批量：一个目录，按文件名自然顺序读取 *.json")
    ap.add_argument("--outdir", help="批量输出目录")
    ap.add_argument("--prefix", help="批量文件名前缀，默认取批次名")
    ap.add_argument("--start", type=int, default=1, help="起始序号，默认 1")
    ap.add_argument("--pad", type=int, default=0, help="序号位宽，默认按总数自动（最少 2 位）")
    ap.add_argument("--no-manifest", action="store_true", help="不写 manifest.csv / index.md")
    ap.add_argument("--merge", action="store_true",
                    help="批量出 PDF 后，额外合成一份多页合集（带书签，每句一页）")
    ap.add_argument("--merge-out", help="合集 PDF 路径，默认 <输出目录>/<前缀>-合集.pdf")
    ap.add_argument("--merge-only", metavar="DIR",
                    help="只合并：把该目录下已有 *.pdf 按文件名自然顺序合成合集，不重新渲染")
    ap.add_argument("--scale", type=int, default=DEFAULT_SCALE,
                    help=f"导出倍率，默认 {DEFAULT_SCALE}（宽度 = 1240 × scale）")
    ap.add_argument("--html", help="另存构建出的 HTML（仅单句）")
    ap.add_argument("--print-html", action="store_true", help="只打印 HTML，不截图")
    ap.add_argument("--debug", action="store_true", help="给标签盒描边，检查是否重叠")
    ap.add_argument("--dpi-width-mm", type=float, default=297.0,
                    help="按该打印宽度估算 DPI，默认 297（A4 横向）")
    ap.add_argument("--fit-width", action="store_true",
                    help="按内容收窄画布，消除右侧大片空白（逐句自适应，不影响断行）")
    ap.add_argument("--fit-pad", type=int, default=12,
                    help="收窄后左右各留的余量 px，默认 12")
    ap.add_argument("--ask", action="store_true",
                    help="交付前两问：打印（TTY 下并询问）导出格式与导出方式的全部选项及默认推荐")
    ap.add_argument("--deliver", choices=["files", "merged", "both"], default=None,
                    help="导出方式：files 各自成文件（单句唯一选项）/ merged 另合成多页 PDF 合集"
                         "/ both 两者都要。merged 与 both 会自动打开 --merge")
    ap.add_argument("--version-bump", choices=["auto", "none", "patch", "minor", "major"],
                    default="auto",
                    help="版本号递增策略：auto 按改动类型自动判断（默认）/ none 只记录不递增"
                         "/ patch 修订 / minor 新增或改说明 / major 破坏性变更")
    ap.add_argument("--no-version-check", action="store_true",
                    help="本次不读取、不写入 VERSION.json（调试用；正常产出建议保留记录）")
    ap.add_argument("--show-version", action="store_true",
                    help="只打印当前版本与最后更新时间（含最近几条版本历史），不渲染")
    args = ap.parse_args()

    # ---- 版本核对（每次运行都做，除非显式跳过）------------------------ #
    if args.show_version:
        vpath = os.path.join(SKILL_DIR, VERSION_FILE)
        data = load_version(vpath)
        if not data:
            print(f"尚未建立版本记录（{vpath} 不存在）。跑一次渲染即会自动生成。")
            return
        print(f"skill     {data.get('skill') or '(未命名)'}")
        print(f"版本      v{data.get('version')}")
        print(f"最后更新  {data.get('updated_at')}")
        print(f"上次核对  {data.get('checked_at')}")
        hist = data.get("history") or []
        if hist:
            print(f"\n最近 {min(5, len(hist))} 次版本记录：")
            for h in hist[-5:][::-1]:
                ch = "、".join(h.get("changed") or []) or "无文件变化"
                print(f"  v{h.get('version')} · {h.get('updated_at')} · "
                      f"{h.get('bump')} · {h.get('reason')}")
                print(f"      {ch}")
        return

    if args.no_version_check:
        VER_INFO.update({"version": "", "updated_at": "", "checked_at": "",
                         "saved": False, "bump": "skip",
                         "reason": "本次按 --no-version-check 跳过核对", "changed": False})
    else:
        check_skill_version(SKILL_DIR, mode=args.version_bump)

    # 只合并已有 PDF：不渲染、不需要浏览器
    if args.merge_only:
        src_dir = os.path.abspath(args.merge_only)
        pdfs = sorted(glob.glob(os.path.join(src_dir, "*.pdf")), key=natural_key)
        # 排除上次生成的合集，避免把自己再合进去
        pdfs = [p for p in pdfs if "-合集" not in os.path.basename(p)]
        if not pdfs:
            raise SystemExit(f"{src_dir} 里没有可合并的 .pdf")
        stem = safe_name(args.prefix or os.path.basename(os.path.normpath(src_dir)))
        out = os.path.abspath(args.merge_out or os.path.join(src_dir, f"{stem}-合集.pdf"))
        known = manifest_labels(src_dir)
        labels = [known.get(os.path.splitext(os.path.basename(p))[0])
                  or os.path.splitext(os.path.basename(p))[0] for p in pdfs]
        st = merge_pdfs(pdfs, out, title=f"{stem} · 共 {len(pdfs)} 句", labels=labels)
        print(f"合并 {len(pdfs)} 份 PDF → {os.path.basename(out)}")
        print(f"{st['pages']} 页 · 宽 {st['mm'][0]:.1f} mm · "
              f"{st['bytes']/1024/1024:.2f} MB · 每份一份书签")
        print(f"文件 {out}")
        if st["pages"] != len(pdfs):
            print(f"⚠ 页数 {st['pages']} 与文件数 {len(pdfs)} 不一致")
        return

    batch_mode = bool(args.batch or args.dir)
    if args.batch and args.dir:
        ap.error("--batch 与 --dir 只能二选一")

    # ---- 交付前两问 ---------------------------------------------------- #
    # --ask 显式问：TTY 下真读回答并直接生效；非交互环境只打印确认卡、
    # 不猜用户的选择（否则会拿默认值静默出一套用户没点名的文件）
    if args.ask:
        interactive = bool(sys.stdin) and sys.stdin.isatty()
        if not interactive:
            print_delivery_card(batch_mode, args.format, args.deliver)
            print("\n（当前不是交互式终端，未读入回答。"
                  "请把上面的答案写成参数重跑。）")
            sys.exit(0)
        fmt_pick, dv_pick = ask_delivery(batch_mode, args.format, args.deliver)
        args.format = fmt_pick
        args.deliver = dv_pick

    if args.deliver is None:
        # 没显式指定方式：沿用 --merge（老用法）推断，默认「分别导出」
        args.deliver = "both" if args.merge else "files"

    if args.deliver in ("merged", "both") and not batch_mode:
        if args.deliver == "merged":
            ap.error("单句只有一张图，没有可合并的内容。"
                     "请用 --deliver files（或省略），多句请走 --batch / --dir")
        print("⚠ 单句无需合并，已按 --deliver files 处理")
        args.deliver = "files"

    if args.deliver in ("merged", "both"):
        args.merge = True
        if args.format not in ("pdf", "both", "all", "svg"):
            ap.error("--deliver merged/both 需要 PDF：请用 --format pdf / svg / both / all")
        if args.format == "svg":
            print("⚠ SVG 无法合并成多页文件：单份合集将以矢量 PDF 交付，"
                  "SVG 仍逐句输出")
    elif args.merge and args.deliver == "files":
        print("⚠ 已指定 --deliver files，忽略 --merge（要合集请用 --deliver both）")
        args.merge = False

    # 格式推断：--format 优先；否则看 -o 的扩展名；都没有就 PNG
    fmt = args.format
    if fmt is None:
        ext = os.path.splitext(args.out or "")[1].lower()
        if ext == ".pdf":
            fmt = "pdf"
        elif ext == ".svg":
            fmt = "svg"
        else:
            fmt = "png"
    args.format = fmt

    browser = find_browser()

    if batch_mode:
        if not args.outdir:
            ap.error("批量模式需要 --outdir 指定输出目录")
        if args.out:
            ap.error("批量模式请用 --outdir，不要用 -o")
        sys.exit(run_batch(args, browser))

    if not args.content:
        ap.error("请提供内容 JSON 路径，或用 --batch / --dir 走批量")

    with open(args.content, "r", encoding="utf-8") as fh:
        doc = json.load(fh)

    if args.print_html:
        sys.stdout.write(build_html(doc, read_asset("style.css"), read_asset("autolayout.js"), args.debug))
        return

    if not args.out:
        ap.error("需要 -o/--out 指定输出路径")

    # 把 -o 归一成「文件名主干 + 扩展名」，扩展名可能是写的、也可能是推断来的
    stem, ext = os.path.splitext(args.out)
    ext = ext.lower()
    typed = ext in (".png", ".pdf", ".svg")   # 用户是否显式写了扩展名
    stem = stem if typed else args.out       # 没写扩展名时，整个路径就是主干

    def target_path(kind: str) -> str:
        """kind 为 png / pdf / svg；用户显式写了该扩展名就原样用，否则补上扩展名。"""
        suffix = "." + kind
        return args.out if (typed and ext == suffix) else stem + suffix

    want_png = args.format in ("png", "both", "all")
    want_pdf = args.format in ("pdf", "both", "all")
    want_svg = args.format in ("svg", "all")
    if want_svg and not want_pdf:      # SVG 以矢量 PDF 为源，必须先出 PDF
        want_pdf = True

    width, zoom = CANVAS_W, 1.0
    if args.fit_width:
        fi = fit_canvas_width(browser, doc, read_asset("style.css"),
                              read_asset("autolayout.js"),
                              args.debug, args.fit_pad)
        width, zoom = fi["width"], fi["zoom"]
        if fi["fitted"]:
            print(f"画布按内容收窄：{CANVAS_W} → {width} px "
                  f"（树最右 {fi['tree']} px，页眉需 {fi['header']} px）")
            if zoom > 1.001:
                print(f"树放大 ×{zoom:.2f} 填满剩余空间")
        else:
            print(f"画布保持 {CANVAS_W} px（{fi['reason']}）")

    if want_png:
        png_out = target_path("png")
        stats = render_one(doc, png_out, browser, args.scale, args.debug, args.html,
                           width=width, zoom=zoom)
        report(stats, png_out, args.scale, args.dpi_width_mm)
    if want_pdf:
        # 只出 SVG 时，PDF 只是转换用的中间件：写到隐藏的临时文件，转完就删，
        # 免得输出目录里多出一份用户没点名的 PDF。
        svg_only = args.format == "svg"
        if svg_only:
            fd, pdf_out = tempfile.mkstemp(
                suffix=".pdf", prefix=".tmp-svg-src-",
                dir=os.path.dirname(os.path.abspath(stem)) or ".")
            os.close(fd)
        else:
            pdf_out = target_path("pdf")
        stats = render_pdf_one(doc, pdf_out, browser, args.debug,
                               width=width, zoom=zoom)
        if not svg_only:
            report_pdf(stats, pdf_out, args.scale)
    if want_svg:
        svg_out = target_path("svg")
        st = pdf_to_svg(pdf_out, svg_out, text_as_path=not args.svg_text)
        report_svg(st, svg_out)
        if svg_only:
            try:
                os.remove(pdf_out)
            except OSError:
                pass
            print("（中间 PDF 已清理，只保留 SVG）")

    for w in validate(doc):
        print("⚠ " + w)


if __name__ == "__main__":
    main()
