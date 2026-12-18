#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""normalize_canvas.py — 把图解产物统一为同一底板尺寸（默认 A4 横向 297×210mm）。

用法：
    python scripts/normalize_canvas.py out/                      # 默认 A4 横向、300 DPI 导出 PNG
    python scripts/normalize_canvas.py out/ --size a4p           # A4 纵向
    python scripts/normalize_canvas.py out/ --no-png --no-svg    # 只改 PDF 底板

行为：
  1. 对目录下每个 `*.pdf`（跳过文件名含「合集」的）：
     新建固定尺寸页面，将原页等比缩放后**居中**放置（四周留 --margin mm 页边距），覆盖原 PDF。
  2. 用统一底板后的 PDF 重新导出同名 PNG（--dpi，默认 300）与 SVG（文字转轮廓，不依赖字体）。
  3. 合集须在本脚本之后用 `make_diagram.py --merge-only out/` 重建，页面即同为统一底板。

依赖：PyMuPDF（与 --merge 相同）。
"""
import argparse
import pathlib
import sys

SIZES = {"a4l": (297.0, 210.0), "a4p": (210.0, 297.0)}
MM2PT = 72.0 / 25.4


def normalize_pdf(pdf: pathlib.Path, width_mm: float, height_mm: float,
                  margin_mm: float, dpi: int, do_png: bool, do_svg: bool) -> str:
    """统一单页 PDF 底板并重导出 PNG/SVG。已是目标尺寸则跳过缩放（幂等）。返回状态说明。"""
    import pymupdf

    W = width_mm * MM2PT
    H = height_mm * MM2PT
    m = margin_mm * MM2PT

    src = pymupdf.open(str(pdf))
    page = src[0]
    r = page.rect
    skipped = abs(r.width - W) < 1.0 and abs(r.height - H) < 1.0
    if not skipped:
        scale = min((W - 2 * m) / r.width, (H - 2 * m) / r.height)
        w = r.width * scale
        h = r.height * scale
        x0 = (W - w) / 2
        y0 = (H - h) / 2
        out = pymupdf.open()
        out.new_page(width=W, height=H)
        out[0].show_pdf_page(pymupdf.Rect(x0, y0, x0 + w, y0 + h), src, 0)
        tmp = pdf.with_suffix(".norm.pdf")
        out.save(str(tmp))
        src.close()
        out.close()
        tmp.replace(pdf)
    else:
        src.close()

    doc = pymupdf.open(str(pdf))
    pg = doc[0]
    if do_png:
        pg.get_pixmap(dpi=dpi).save(str(pdf.with_suffix(".png")))
    if do_svg:
        try:
            svg = pg.get_svg_image(text_as_path=True)
        except TypeError:
            svg = pg.get_svg_image()
        pdf.with_suffix(".svg").write_text(svg, encoding="utf-8")
    doc.close()
    return "已是目标底板（跳过缩放，仅重导出）" if skipped else "已重建底板"


def _png_size(path: pathlib.Path):
    import struct
    with open(path, "rb") as fh:
        head = fh.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", head[16:24])
    return w, h


def refresh_manifest(indir: pathlib.Path, width_mm: float, height_mm: float) -> None:
    """统一底板后同步 manifest.csv 的尺寸/倍率，并重写 index.md（若存在）。"""
    import csv
    mf = indir / "manifest.csv"
    if not mf.exists():
        return
    with open(mf, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.reader(fh))
    if not rows:
        return
    header, body = rows[0], rows[1:]

    def col(name):
        return header.index(name) if name in header else None

    ci_name, ci_size, ci_scale = col("文件名"), col("尺寸"), col("倍率")
    for row in body:
        if ci_name is None or not row:
            continue
        first = row[ci_name].split("+")[0].strip()
        if not first:
            continue
        stem = pathlib.Path(first).stem
        png, svg, pdf = (indir / (stem + s) for s in (".png", ".svg", ".pdf"))
        parts = []
        if png.exists():
            sz = _png_size(png)
            if sz:
                parts.append(f"{sz[0]}×{sz[1]}")
        parts.append(f"{width_mm:.0f}×{height_mm:.0f}mm/1页")
        if svg.exists():
            parts.append(f"{svg.stat().st_size // 1024}KB矢量")
        if ci_size is not None:
            row[ci_size] = " / ".join(parts)
        if ci_scale is not None:
            row[ci_scale] = "A4统一底板"
    with open(mf, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(header)
        w.writerows(body)

    idx = indir / "index.md"
    lines = [
        f"# 输出清单（index）· 统一底板 A4 {'横向' if width_mm > height_mm else '纵向'} {width_mm:.0f}×{height_mm:.0f}mm",
        "",
        "> 底板已统一（PNG 300DPI 由底板重导出）；合集在统一底板之后由 `make_diagram.py --merge-only` 重建。",
        "",
        "| " + " | ".join(header) + " |",
        "|" + "---|" * len(header),
    ]
    for row in body:
        lines.append("| " + " | ".join(c.replace("|", "\\|") for c in row) + " |")
    idx.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser(description="统一图解底板尺寸（默认 A4 横向）")
    ap.add_argument("indir", help="图解输出目录（含 *.pdf）")
    ap.add_argument("--size", default="a4l", choices=sorted(SIZES), help="a4l=A4 横向（默认）/ a4p=A4 纵向")
    ap.add_argument("--dpi", type=int, default=300, help="PNG 分辨率（默认 300）")
    ap.add_argument("--margin", type=float, default=8.0, help="页边距 mm（默认 8）")
    ap.add_argument("--no-png", action="store_true")
    ap.add_argument("--no-svg", action="store_true")
    args = ap.parse_args()

    indir = pathlib.Path(args.indir)
    pdfs = [p for p in sorted(indir.glob("*.pdf")) if "合集" not in p.stem]
    if not pdfs:
        print("未找到单页 PDF；先运行 make_diagram.py 出图，再执行本脚本。", file=sys.stderr)
        return 1

    w_mm, h_mm = SIZES[args.size]
    for pdf in pdfs:
        status = normalize_pdf(pdf, w_mm, h_mm, args.margin, args.dpi,
                               not args.no_png, not args.no_svg)
        print(f"{pdf.name} → {w_mm:.0f}×{h_mm:.0f}mm（{status}）")

    refresh_manifest(indir, w_mm, h_mm)

    print(f"\n完成：{len(pdfs)} 份单页已统一为 {w_mm:.0f}×{h_mm:.0f}mm；manifest/index 已同步。"
          "如需合集，接着运行：python scripts/make_diagram.py --merge-only <目录> --prefix <前缀>")
    return 0


if __name__ == "__main__":
    sys.exit(main())