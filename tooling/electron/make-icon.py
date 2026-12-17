"""生成 LexiNote 应用图标（.ico 多尺寸 + .png 预览）。

视觉沿用站内的 Terrazzo 纸墨语言：纸色底、2px 墨线、锈色只作一处信号。
图标只用三个元素——纸片、墨线、锈色横条——避免小尺寸下糊成一团。
"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.join(os.path.dirname(__file__), "resources")
os.makedirs(OUT_DIR, exist_ok=True)

# Terrazzo token 近似值（oklch 转 sRGB 的目视结果）
PAPER = (245, 242, 236)
PAPER_2 = (232, 226, 214)
INK = (26, 24, 22)
ACCENT = (168, 74, 42)

S = 1024


def rr(draw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def build(size=S):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    pad = int(size * 0.055)
    r = int(size * 0.16)

    # 硬偏移的影子：纸墨语言的核心，偏移量随尺寸等比
    off = int(size * 0.035)
    rr(d, [pad + off, pad + off, size - pad + off, size - pad + off], r, fill=PAPER_2)

    # 纸片本体
    rr(d, [pad, pad, size - pad, size - pad], r, fill=PAPER, outline=INK, width=max(2, int(size * 0.022)))

    # 锈色信号条：右上角一段短横，位置固定不随内容变
    bar_w = int(size * 0.20)
    bar_h = int(size * 0.035)
    bar_x = size - pad - int(size * 0.085) - bar_w
    bar_y = pad + int(size * 0.105)
    rr(d, [bar_x, bar_y, bar_x + bar_w, bar_y + bar_h], bar_h // 2, fill=ACCENT)

    # 主体字形：LexiNote 的 L 与 N 组合成一个书页折角意象
    # 用衬线体让「法律文本」的气质出来
    font_path = "C:/Windows/Fonts/georgiab.ttf"
    try:
        font = ImageFont.truetype(font_path, int(size * 0.40))
    except OSError:
        font = ImageFont.load_default()

    text = "LN"
    bbox = d.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (size - tw) / 2 - bbox[0]
    ty = size * 0.585 - th / 2 - bbox[1]
    d.text((tx, ty), text, font=font, fill=INK)

    # 字下的双线：法规条文的分隔线，兼作视觉压边
    # 位置要落在字母基线以下：0.735 时黑线会横穿 L 的脚，0.795 才干净
    line_y = int(size * 0.795)
    lw = max(2, int(size * 0.014))
    lx1 = int(size * 0.235)
    lx2 = int(size * 0.565)
    d.line([lx1, line_y, lx2, line_y], fill=INK, width=lw)
    d.line([lx1, line_y + lw * 3, int(size * 0.455), line_y + lw * 3], fill=ACCENT, width=lw)

    return img


def main():
    base = build()

    png_path = os.path.join(OUT_DIR, "icon.png")
    base.resize((512, 512), Image.LANCZOS).save(png_path)
    print("PNG  ->", png_path)

    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    ico_path = os.path.join(OUT_DIR, "icon.ico")
    base.save(ico_path, format="ICO", sizes=[(s, s) for s in ico_sizes])
    print("ICO  ->", ico_path, f"({len(ico_sizes)} 档)")

    # 小尺寸单独存一份，用来肉眼确认 16px 下还能认出来
    for s in (16, 32, 48):
        small = base.resize((s, s), Image.LANCZOS)
        small.save(os.path.join(OUT_DIR, f"icon-{s}.png"))
    print("预览 ->", OUT_DIR)


if __name__ == "__main__":
    main()