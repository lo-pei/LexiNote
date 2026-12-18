#!/usr/bin/env python3
"""smoke_test.py — 技能自检：URL 构造、引注解析、核验算法，不依赖网络。

用法：
    python scripts/smoke_test.py          # 纯离线，测算法与构造
    python scripts/smoke_test.py --online # 额外实测 4 个来源可达性

离线部分可随时跑，用来确认改脚本没把规则改坏。
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fetch_case  # noqa: E402
import verify_case  # noqa: E402

fails: list[str] = []


def check(name: str, got, want) -> None:
    ok = got == want
    print(f"  {'PASS' if ok else 'FAIL'}  {name}: {got!r}" + ("" if ok else f" ≠ {want!r}"))
    if not ok:
        fails.append(name)


print("[1] 引注解析")
for cite, want in [
    ("400 U.S. 25", (400, "U.S.", 25)),
    ("410 U.S. 113", (410, "U.S.", 113)),
    ("5 U.S. 137", (5, "U.S.", 137)),
    ("347 U. S. 483", (347, "U. S.", 483)),
]:
    m = fetch_case.CITE_RE.match(cite)
    check(cite, (int(m["vol"]), m["rep"], int(m["page"])) if m else None, want)

m = fetch_case.CITE_RE.match("Alford 案")
check("非法引注返回 None", m, None)

print("\n[2] URL 构造")
c = fetch_case.candidates(400, "U.S.", 25)
check("govinfo 页码不补零", c["govinfo"]["url"].endswith("USREPORTS-400-25.pdf"), True)
check("loc 卷页补零到3位", c["loc"]["url"].endswith("usrep400/usrep400025/usrep400025.pdf"), True)
check("cap 页补零到4位", c["cap"]["url"].endswith("/us/400/cases/0025-01.json"), True)
c1 = fetch_case.candidates(5, "U.S.", 1)
check("loc vol=5 → usrep005", c1["loc"]["url"].endswith("usrep005/usrep005001/usrep005001.pdf"), True)
c2 = fetch_case.candidates(1000, "F.3d", 1)
check("F.3d → f3d", c2["cap"]["url"].endswith("/f3d/1000/cases/0001-01.json"), True)
c3 = fetch_case.candidates(100, "F. Supp. 3d", 42)
check("F. Supp. 3d → f-supp-3d", c3["cap"]["url"].endswith("/f-supp-3d/100/cases/0042-01.json"), True)

print("\n[3] 核验算法（合成文本）")

# 脚注链必须跳过卷号噪声
raw = """1 First note here.
26 N. J. 222, 139 A. 2d 300 (1958)
2 Second note.
43 Wash. 2d 358, 261 P. 2d 400
3 Third note.
48 F. 2d 767 (CA6 1931)
4 Fourth note.
"""
check("脚注链跳过卷号噪声", verify_case.footnote_chain(raw), [1, 2, 3, 4])

check("脚注跳号时保守截断", verify_case.footnote_chain("1 A\n2 B\n4 D\n"), [1, 2])
check("无脚注返回空", verify_case.footnote_chain("no marks here"), [])

raw2 = "25\nbody text\n26\nmore body\n27\ntail"
check("页码标记按区间过滤", verify_case.page_marks(raw2, 25, 40), [25, 26, 27])
check("页码标记剔除区间外", verify_case.page_marks("25\n99\n26", 25, 40), [25, 26])

# 同源判定：同文不同空白应 Jaccard=1
t = "the quick brown fox jumps over the lazy dog again and again"
s1 = verify_case.shingles(verify_case.normalize(t))
s2 = verify_case.shingles(verify_case.normalize("The  quick brown FOX jumps\nover the lazy dog, again and again"))
check("归一化后同文 Jaccard=1", round(len(s1 & s2) / len(s1 | s2), 4), 1.0)

s3 = verify_case.shingles(verify_case.normalize("completely different words about maritime insurance liability"))
check("异文 Jaccard=0", round(len(s1 & s3) / len(s1 | s3), 4), 0.0)

print("\n[4] 重音污染（字符映射缺陷）")
q = verify_case.quality("The court held that the plea was valid")
check("无重音 = 0", q["accent_ratio"], 0.0)
check("无重音时无样例", q["accent_samples"], [])

# GovInfo 型缺陷：a→â，英文判决里不该出现
q2 = verify_case.quality("The court hâve held that the défendant was válid")
check("重音污染被检出", q2["accent_hits"], 3)
check("样例按字母序去重", q2["accent_samples"], ["défendant", "hâve", "válid"])

# 已知局限：字母替换型 OCR 错词不触发重音，本指标测不出，须靠 deviation()
q3 = verify_case.quality("Blaokmun delivered the opinion")
check("已知局限：字母替换型错词测不出", q3["accent_hits"], 0)

print("\n[4b] 独有词率（横向比对才抓得住字母替换）")
rows = [
    {"file": "a", "text": "Blackmun delivered the opinion of the court today"},
    {"file": "b", "text": "Blaokmun delivered the opinion of the court today"},  # OCR 把 c 认成 a
    {"file": "c", "text": "Blackmun delivered the opinion of the court today"},
]
dev = verify_case.deviation(rows)
check("b 版 Blaokmun 被列为独有词", "blaokmun" in dev["b"]["oov_samples"], True)
check("a 版无独有词", dev["a"]["oov_ratio"], 0.0)
check("b 版独有词率 > 0", dev["b"]["oov_ratio"] > 0, True)

print("\n[4c] 页区间上限必须随实际页数伸缩")
# 曾写死 lo+30：410 U.S. 113（66 页）被截断成 47%，误判无合格底本
raw_long = "\n".join(str(p) for p in range(113, 179))  # 66 个页码
check("长判决页码全部保留（113–178）", len(verify_case.page_marks(raw_long, 113, 113 + 65)), 66)
check("旧写死上限会丢掉一半", len(verify_case.page_marks(raw_long, 113, 113 + 30)), 31)

print("\n[5] CLI 帮助可用")
for script in ("fetch_case.py", "verify_case.py"):
    r = subprocess.run([sys.executable, str(HERE / script), "--help"], capture_output=True, text=True)
    check(f"{script} --help", r.returncode, 0)

if "--online" in sys.argv:
    print("\n[6] 在线可达性（实测）")
    probes = {
        "govinfo": "https://www.govinfo.gov/content/pkg/USREPORTS-400/pdf/USREPORTS-400-25.pdf",
        "loc": "https://tile.loc.gov/storage-services/service/ll/usrep/usrep400/usrep400025/usrep400025.pdf",
        "cornell": "https://www.law.cornell.edu/supremecourt/text/400/25",
        "cap": "https://static.case.law/us/400/cases/0025-01.json",
    }
    for label, url in probes.items():
        r = fetch_case.fetch(url)
        print(f"  {'PASS' if r['ok'] else 'FAIL'}  {label}: {r['reason']} ({len(r.get('body', b'')):,} bytes)")
        if not r["ok"]:
            fails.append(f"online:{label}")

print()
if fails:
    print(f"[✗] {len(fails)} 项失败：{', '.join(fails)}")
    sys.exit(1)
print("[✓] 全部通过")