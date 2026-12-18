#!/usr/bin/env python3
"""verify_case.py — 对已下载的判例原件做机器交叉核验，选出底本。

用法：
    python verify_case.py D:/tmp/lsrun -o D:/tmp/lsrun/核验报告.md
    python verify_case.py D:/tmp/lsrun --json
    python verify_case.py a.pdf b.pdf c.json --expect-page 25

核验五件事：
  1. 同源度（5-gram Jaccard）——确认是同一个判决，不是同案异判或别的案。
  2. 覆盖率——谁缺内容。
  3. 页码标记——能否做 pinpoint cite。
  4. 脚注链——脚注是否被 OCR 吃掉。
  5. 缺陷度：重音污染率（抓字体映射缺陷）+ 独有词率（抓字母替换型 OCR 错词）。

底本判定顺序（硬规则优先，得分仅作同分裁决）：
  页码标记率 ≥60% > 脚注连续 > 重音率达标 > 重音率低 > 词数。

⚠️ 关键取舍：重音污染率不参与淘汰，只用于披露所选底本的缺陷。实测 GovInfo
重音率 1.72% 但页码脚注齐全，LOC 重音率 0% 但页码脚注近乎全丢；若把清洁度
排在页码之前，会系统性地把「干净的转录本」（CAP/Cornell，无页码）选成底本。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

# ---------- 文本抽取 ----------

def text_from_pdf(path: Path) -> tuple[str, int]:
    try:
        import pymupdf
    except ImportError:
        import fitz as pymupdf  # 旧版包名
    doc = pymupdf.open(str(path))
    return "\n".join(p.get_text() for p in doc), doc.page_count


def text_from_json(path: Path) -> tuple[str, int]:
    d = json.loads(path.read_text(encoding="utf-8"))
    cb = d.get("casebody") or {}
    parts = [cb.get("head_matter", "")]
    for op in cb.get("opinions", []):
        parts.append(op.get("text", ""))
    return "\n".join(p for p in parts if p), 0


def text_from_html(path: Path) -> tuple[str, int]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    try:
        from lxml import html as LH
        doc = LH.fromstring(raw)
        nodes = doc.xpath('//div[@class="bodytext"]') or doc.xpath("//body")
        if nodes:
            ps = nodes[0].xpath(".//p")
            if ps:
                return "\n".join(" ".join(p.text_content().split()) for p in ps), 0
    except Exception:
        pass
    txt = re.sub(r"(?is)<(script|style).*?</\1>", " ", raw)
    txt = re.sub(r"(?i)<br\s*/?>|</p>", "\n", txt)
    txt = re.sub(r"<[^>]+>", " ", txt)
    import html as H
    return re.sub(r"[ \t]+", " ", H.unescape(txt)), 0


def load_text(path: Path) -> tuple[str, int, str]:
    suf = path.suffix.lower()
    if suf == ".pdf":
        t, n = text_from_pdf(path)
        return t, n, "pdf"
    if suf == ".json":
        t, n = text_from_json(path)
        return t, n, "json"
    if suf in (".html", ".htm"):
        t, n = text_from_html(path)
        return t, n, "html"
    return path.read_text(encoding="utf-8", errors="replace"), 0, "text"


# ---------- 指标 ----------

def normalize(t: str) -> str:
    t = t.replace("\u2014", "-").replace("\u2013", "-").replace("\u2019", "'")
    t = t.lower()
    t = re.sub(r"[^a-z0-9' ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def shingles(t: str, n: int = 5) -> set[str]:
    w = t.split()
    return {" ".join(w[i:i + n]) for i in range(max(0, len(w) - n + 1))}


TOK = re.compile(r"[A-Za-z\u00C0-\u00FF][A-Za-z\u00C0-\u00FF'\-]*")
ACCENT = re.compile(r"[\u00C0-\u00FF]")


def quality(raw: str) -> dict:
    """OCR/字体映射缺陷指标。

    早先用「纯小写字母词占比」，实测无效：分词后几乎每个 token 都是合法字母串，
    `Blaokmun` 也算干净，指标退化为「检测全大写词」。真正常见的缺陷是**系统性字符
    映射错误**（字体 CMap 缺字形，`a`→`â`、`e`→`é`）与 **OCR 符号污染**。英文判决
    本体几乎不含法/德式重音字母，因此「含重音字母的词占比」是高区分度信号。
    实测：GovInfo 1.72%（94 处，`have` 全部作 `hâve`）／LOC 0%／Cornell 0%。

    已知局限：字母替换型 OCR 错词（`Blackmun`→`Blaokmun`）不触发重音，
    本指标测不出，须靠多版本比对（见 deviation）。
    """
    toks = TOK.findall(raw)
    n = len(toks)
    acc = [w for w in toks if ACCENT.search(w)]
    junk = len(re.findall(r"[\u25A0\u2588]", raw))  # ■ █ 替换符
    return {
        "words": n,
        "accent_hits": len(acc),
        "accent_ratio": round(len(acc) / max(1, n), 4),
        "accent_samples": sorted(set(acc))[:8],
        "replacement_chars": junk,
        "nonascii": len(re.findall(r"[^\x00-\x7f]", raw)),
    }


def page_marks(raw: str, lo: int, hi: int) -> list[int]:
    """独立行、落在判例页区间内的纯数字，按出现顺序去重。"""
    seen: list[int] = []
    for m in re.findall(r"(?m)^\s*(\d{2,4})\s*$", raw):
        v = int(m)
        if lo <= v <= hi and v not in seen:
            seen.append(v)
    return seen


def footnote_chain(raw: str, limit: int = 120) -> list[int]:
    """行首 1-2 位数字 + 至少一个字母，从 1 开始按出现顺序贪心取 1,2,3…

    不能取「最长连续段」：判例正文里大量以卷号开头的引注（如「26 N. J. 222」
    「43 Wash. 2d 358」）会被误判成脚注标记，把链条打断。改为只认「恰好等于
    期望值的下一个数」，这些噪声因为不符合期望值而被跳过。
    """
    nums = [int(m) for m in re.findall(r"(?m)^\s*(\d{1,2})\s+[A-Za-z\u201c\"']", raw)]
    chain: list[int] = []
    expected = 1
    for n in nums:
        if n == expected and n <= limit:
            chain.append(n)
            expected += 1
    return chain


def deviation(rows: list[dict]) -> dict[str, dict]:
    """多版本共识偏离度：以「在 ≥半数版本出现的词型」为共识，算各版的独有词率。

    这是揪出字母替换型 OCR 错误（`Blaokmun`）唯一可行的机器办法——单看一份文件时
    无法判断某个词是否正确，只有横向比对才能发现「这个词只有这一版才有」。
    实测 400 U.S. 25：CAP 2.05% / Cornell 1.87% / LOC 3.36% / GovInfo 4.40%。
    偏离率高不等于差：真缺内容的版本 OOV 也高，须结合覆盖率看。
    """
    toks = {r["file"]: [w.lower() for w in TOK.findall(r["text"])] for r in rows}
    df: dict[str, int] = {}
    for f, ws in toks.items():
        for w in set(ws):
            df[w] = df.get(w, 0) + 1
    need = max(2, (len(rows) + 1) // 2)
    consensus = {w for w, c in df.items() if c >= need}

    out: dict[str, dict] = {}
    for f, ws in toks.items():
        n = len(ws)
        uniq = [w for w in set(ws) if w not in consensus]
        hit = sum(1 for w in ws if w not in consensus)
        out[f] = {
            "oov_ratio": round(hit / max(1, n), 4),
            "oov_types": len(uniq),
            "oov_samples": sorted(uniq)[:10],
        }
    return out


def read_manifest(folder: Path) -> dict:
    mp = folder / "manifest.json"
    if mp.exists():
        try:
            return json.loads(mp.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


# ---------- 主流程 ----------

def main() -> int:
    ap = argparse.ArgumentParser(description="判例原件交叉核验")
    ap.add_argument("paths", nargs="+", help="目录（读 manifest）或直接给文件")
    ap.add_argument("-o", "--out", default="", help="输出 核验报告.md")
    ap.add_argument("--json", action="store_true", help="只输出 JSON")
    ap.add_argument("--first-page", type=int, default=0, help="判例首页（默认从引注或正文推断）")
    ap.add_argument("--last-page", type=int, default=0, help="判例末页（默认首页+30）")
    ap.add_argument("--citation", default="", help="引注，仅用于报告标题")
    args = ap.parse_args()

    # 收集文件
    files: list[Path] = []
    for p in args.paths:
        pp = Path(p)
        if pp.is_dir():
            files += [f for f in sorted(pp.iterdir())
                      if f.suffix.lower() in (".pdf", ".json", ".html", ".htm", ".txt")
                      and f.name != "manifest.json"]
        elif pp.exists():
            files.append(pp)
        else:
            print(f"[!] 不存在: {pp}", file=sys.stderr)

    if not files:
        print("[!] 没有可核验的文件（先跑 fetch_case.py）", file=sys.stderr)
        return 2

    manifest = read_manifest(Path(args.paths[0])) if Path(args.paths[0]).is_dir() else {}
    labels = {i["file"]: i["source"] for i in manifest.get("items", []) if i.get("ok")}

    rows = []
    for f in files:
        raw, npages, kind = load_text(f)
        if not raw.strip():
            print(f"[!] {f.name}: 抽不出文本（可能是纯图像扫描件，需 OCR）", file=sys.stderr)
            rows.append({"file": f.name, "source": labels.get(f.name, f.stem), "kind": kind,
                         "err": "no text layer", "words": 0})
            continue
        q = quality(raw)
        rows.append({
            "file": f.name,
            "source": labels.get(f.name, f.stem),
            "kind": kind,
            "pages": npages,
            "text": raw,
            **q,
        })

    good = [r for r in rows if "err" not in r]
    if not good:
        print("[!] 全部文件均无可抽文本，无法核验", file=sys.stderr)
        return 3

    # 页码范围
    lo = args.first_page
    if not lo:
        cite = args.citation or manifest.get("citation", "")
        m = re.search(r"(\d+)\s+[A-Za-z][A-Za-z.\s]*?\s+(\d+)", cite)
        lo = int(m.group(2)) if m else 1
    hi = args.last_page
    if not hi:
        # 上限必须由实际页数推出，不能写死偏移量。
        # 曾写死 lo+30：410 U.S. 113（66 页）被截到 47% 页码标记率，误判为
        # 「无版本满足硬条件」。判决越长，截断越狠——长判决恰恰最需要页码。
        max_pages = max((r.get("pages") or 0) for r in good)
        hi = lo + max(max_pages - 1, 30)

    for r in good:
        pm = page_marks(r["text"], lo, hi)
        r["page_marks"] = pm
        r["page_mark_n"] = len(pm)
        # 无分页概念的格式（json/html/txt）不参与页码率计算，避免 0% 被误读为「页码全丢」
        r["has_pages"] = r["pages"] > 0
        r["page_mark_rate"] = round(len(pm) / r["pages"], 3) if r["pages"] else None
        r["fn"] = footnote_chain(r["text"])
        r["fn_n"] = len(r["fn"])

    # 同源度矩阵
    sh = {r["file"]: shingles(normalize(r["text"])) for r in good}
    matrix = {}
    for a in sh:
        for b in sh:
            if a >= b:
                continue
            inter = len(sh[a] & sh[b])
            jac = inter / max(1, len(sh[a] | sh[b]))
            matrix[f"{a}|{b}"] = {
                "jaccard": round(jac, 4),
                "cover_a": round(inter / max(1, len(sh[a])), 4),
                "cover_b": round(inter / max(1, len(sh[b])), 4),
            }

    # 多版本共识偏离度
    dev = deviation(good) if len(good) >= 2 else {}
    for r in good:
        d = dev.get(r["file"], {})
        r["oov_ratio"] = d.get("oov_ratio", 0.0)
        r["oov_samples"] = d.get("oov_samples", [])

    # 底本判定：硬规则优先
    for r in good:
        r["pass_page"] = (r["page_mark_rate"] is not None and r["page_mark_rate"] >= 0.60)
        r["pass_fn"] = r["fn_n"] >= 3
        r["pass_accent"] = r["accent_ratio"] <= 0.01
        r["eligible"] = r["pass_page"] and r["pass_fn"]
    pool = [r for r in good if r["eligible"]]
    fallback = False
    if not pool:
        # 全部不合格：退化为按可核指标排序，但必须在报告里明说「无版本满足引用底本条件」
        fallback = True
        pool = good
    pool.sort(
        key=lambda r: (
            r["pass_page"],
            r["page_mark_n"],
            r["fn_n"],
            r["pass_accent"],
            -r["accent_ratio"],
            r["words"],
        ),
        reverse=True,
    )
    base = pool[0]

    # 辅助材料：同源度低于 0.35 的，不是同一判决正文
    aux = [r["source"] for r in good if r is not base
           and matrix.get(f"{r['file']}|{base['file']}", matrix.get(f"{base['file']}|{r['file']}", {})).get("jaccard", 1) < 0.35]

    result = {
        "citation": args.citation or manifest.get("citation", ""),
        "page_range": [lo, hi],
        "base": base["source"],
        "fallback": fallback,
        "base_reasons": {
            "page_marks": (f"{base['page_mark_n']} 处 / {base['pages']} 页（{base['page_mark_rate']:.0%}）"
                           if base["page_mark_rate"] is not None
                           else f"{base['page_mark_n']} 处（该格式无分页）"),
            "footnotes": f"连续 {base['fn_n']} 条" if base["fn_n"] else "未检出连续脚注",
            "accent": f"{base['accent_ratio']:.2%}（{base['accent_hits']} 处重音污染）",
            "words": base["words"],
        },
        "auxiliary_suspects": aux,
        "rows": [{k: v for k, v in r.items() if k not in ("text", "fn")} for r in good],
        "matrix": matrix,
    }

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(render_md(result, good, matrix))
        if args.out:
            Path(args.out).write_text(render_md(result, good, matrix), encoding="utf-8")
            print(f"\n[✓] 报告已写 {args.out}", file=sys.stderr)
    return 0


def render_md(res: dict, rows: list[dict], matrix: dict) -> str:
    lo, hi = res["page_range"]
    L = [f"# 判例核验报告：{res['citation'] or '（未标引注）'}", ""]
    L.append(f"核验页区间：{lo}–{hi}　|　参与核验：{len(rows)} 份")
    L.append("")
    L.append(f"## 底本：**{res['base']}**")
    L.append("")
    if res.get("fallback"):
        L.append("> ⚠️ **没有版本同时满足「页码标记率 ≥60%」与「脚注连续」两项硬条件。**")
        L.append("> 下列底本仅为现有材料中的相对最优，**引用前须补取官方 PDF**（GovInfo/LOC）。")
        L.append("")
    for k, v in res["base_reasons"].items():
        label = {"page_marks": "页码标记", "footnotes": "脚注链", "accent": "重音污染",
                 "words": "词数"}[k]
        L.append(f"- {label}：{v}")
    L.append("")
    L.append("## 指标对照")
    L.append("")
    L.append("| 来源 | 类型 | 页数 | 词数 | 页码标记 | 标记率 | 脚注链 | 重音污染 | 独有词率 | 可作底本 |")
    L.append("|---|---|---|---|---|---|---|---|---|---|")
    for r in rows:
        rate = f"{r['page_mark_rate']:.0%}" if r.get("page_mark_rate") is not None else "—"
        pages = r.get("pages", 0) or "—"
        L.append(
            f"| {r['source']} | {r['kind']} | {pages} | {r['words']} | "
            f"{r['page_mark_n']} | {rate} | {r['fn_n']} | "
            f"{r['accent_ratio']:.2%} | {r.get('oov_ratio', 0):.2%} | "
            f"{'是' if r.get('eligible') else '否'} |"
        )
    L.append("")
    # 污染样例：把具体错词列出来，用户可回原文核对
    polluted = [r for r in rows if r.get("accent_hits")]
    if polluted:
        L.append("### 重音污染样例（字符映射缺陷，非版本差异）")
        L.append("")
        for r in polluted:
            L.append(f"- **{r['source']}**（{r['accent_hits']} 处）：{'、'.join(r.get('accent_samples', [])[:8])}")
        L.append("")
    oov = [r for r in rows if r.get("oov_samples")]
    if oov and len(rows) >= 2:
        L.append("### 各版独有词（仅该版出现，多为 OCR 错词或真缺内容）")
        L.append("")
        for r in oov:
            L.append(f"- **{r['source']}**（{r['oov_ratio']:.2%}）：{'、'.join(r['oov_samples'][:8])}")
        L.append("")
    L.append("## 同源度（5-gram Jaccard）")
    L.append("")
    L.append("| 版本对 | Jaccard | 覆盖率 A | 覆盖率 B | 判定 |")
    L.append("|---|---|---|---|---|")
    for k, v in matrix.items():
        a, b = k.split("|")
        j = v["jaccard"]
        verdict = "同源" if j >= 0.35 else ("待疑" if j >= 0.05 else "不同文本")
        L.append(f"| {a} ↔ {b} | {j} | {v['cover_a']} | {v['cover_b']} | {verdict} |")
    L.append("")
    if res["auxiliary_suspects"]:
        L.append("## 辅助/存疑材料")
        L.append("")
        L.append("以下与底本同源度低于 0.35，不是同一判决正文，**不得作为引用或翻译底本**：")
        L.append("")
        for a in res["auxiliary_suspects"]:
            L.append(f"- {a}")
        L.append("")
    L.append("## 判据说明")
    L.append("")
    L.append("- 页码标记率 <60% 的版本无法做 pinpoint cite，不作为引用底本（硬规则）。")
    L.append("- 脚注链断开的版本不得作为翻译底本（注释属判词论证）。")
    L.append("- 同源度 ≥0.35 判同一判决的不同版本；<0.05 判不同文本。阈值取自 400 U.S. 25 实测（同源 0.57–0.69，异源 0.0007）。")
    L.append("- 重音污染 = 含法/德式重音字母的词占比。英文判决本体几乎不含此类字母，出现即为字体映射缺陷（实测 GovInfo 1.72% 全为 `a→â`）。")
    L.append("- 独有词率 = 仅在本版出现的词占比，用于发现字母替换型 OCR 错词（`Blackmun`→`Blaokmun` 不触发重音，只能靠横向比对）。")
    L.append("- **重音污染与独有词率不可互相替代，也不构成绝对优劣**：实测同一案 GovInfo 重音高但独有词率亦高、LOC 相反。底本取舍以页码与脚注为先，其余差异如实列出供人工判断。")
    return "\n".join(L)


if __name__ == "__main__":
    sys.exit(main())