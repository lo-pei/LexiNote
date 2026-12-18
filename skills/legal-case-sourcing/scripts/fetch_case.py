#!/usr/bin/env python3
"""fetch_case.py — 按引注定位并下载英文判例原件。

用法：
    python fetch_case.py "400 U.S. 25" -o out/
    python fetch_case.py "400 U.S. 25" -o out/ --only govinfo,loc,cap
    python fetch_case.py --url "https://..." -o out/ --label custom

设计原则：
  1. 引注是唯一入口，不靠案名模糊搜。
  2. 浏览器 UA 必备（裸 requests UA 会被 403）。
  3. 0 字节与 302→error 都算失败，不看状态码看终态。
  4. 每个产物记 sha256 / content-type / final_url 到 manifest.json。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

# 引注解析：卷号 判例集缩写 起始页
CITE_RE = re.compile(
    r"^\s*(?P<vol>\d{1,4})\s+(?P<rep>[A-Za-z][A-Za-z.\s]*?)\s+(?P<page>\d{1,4})\s*$"
)

# 判例集缩写 -> CAP slug（不含点号与空格）
# 注意：纽约州 reporter 的 slug 不按「点号换连字符」的直觉走。
# 实测 "n-y-2d" / "n.y.2d" / "ny2d" / "new-york-2d" 全 404，只有 "ny-2d" 命中
# （31 N.Y.2d 121 → 61,659B JSON）。未实测过的纽约州 reporter 不要凭猜测填。
CAP_SLUG = {
    "u.s.": "us", "us": "us",
    "f.2d": "f2d", "f2d": "f2d",
    "f.3d": "f3d", "f3d": "f3d",
    "f.supp.": "f-supp", "f.supp": "f-supp",
    "f.supp.2d": "f-supp-2d",
    "f.supp.3d": "f-supp-3d",
    "s.ct.": "s-ct",
    "l.ed.2d": "l-ed-2d",
    # 纽约州（实测）
    "n.y.2d": "ny-2d", "ny.2d": "ny-2d", "ny2d": "ny-2d",
}


def norm_rep(rep: str) -> str:
    """判例集缩写归一：去多余空白、小写、保留内部点。"""
    return re.sub(r"\s+", "", rep).lower()


def candidates(vol: int, rep: str, page: int) -> dict[str, dict]:
    """返回 {source_label: {url, kind, note}}。只列实测可达的构造式。"""
    out: dict[str, dict] = {}
    rep_n = norm_rep(rep)

    if rep_n in ("u.s.", "us"):
        out["govinfo"] = {
            "url": f"https://www.govinfo.gov/content/pkg/USREPORTS-{vol}/pdf/USREPORTS-{vol}-{page}.pdf",
            "kind": "pdf",
            "note": "美国政府出版局官方电子版；页码不补零",
        }
        out["loc"] = {
            "url": (
                f"https://tile.loc.gov/storage-services/service/ll/usrep/"
                f"usrep{vol:03d}/usrep{vol:03d}{page:03d}/usrep{vol:03d}{page:03d}.pdf"
            ),
            "kind": "pdf",
            "note": "美国国会图书馆官方扫描件；卷与页均补零至 3 位",
        }
        out["cornell"] = {
            "url": f"https://www.law.cornell.edu/supremecourt/text/{vol}/{page}",
            "kind": "html",
            "note": "康奈尔 LII 网页全文；可抓，无页码标记",
        }
        out["cap"] = {
            "url": f"https://static.case.law/us/{vol}/cases/{page:04d}-01.json",
            "kind": "json",
            "note": "Harvard CAP 结构化 JSON；有元数据与判词分栏，无页码无脚注",
        }

    slug = CAP_SLUG.get(rep_n)
    if slug and slug != "us":
        out["cap"] = {
            "url": f"https://static.case.law/{slug}/{vol}/cases/{page:04d}-01.json",
            "kind": "json",
            "note": f"Harvard CAP 结构化 JSON（reporter={slug}）",
        }

    return out


def fetch(url: str, referer: str | None = None, timeout: int = 60) -> dict:
    """下载并返回终态信息。失败不抛异常，返回 ok=False 与原因。"""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})
    if referer:
        req.add_header("Referer", referer)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            ctype = r.headers.get("Content-Type", "")
            final = r.geturl()
            status = r.status
    except urllib.error.HTTPError as e:
        return {"ok": False, "status": e.code, "reason": f"HTTP {e.code}", "body": b"", "ctype": "", "final": url}
    except Exception as e:  # 超时、DNS、TLS
        return {"ok": False, "status": 0, "reason": f"{type(e).__name__}: {e}", "body": b"", "ctype": "", "final": url}

    # 302 到错误页：GovInfo 未收录的 granule 会 200 + /error
    if "/error" in final:
        return {"ok": False, "status": status, "reason": "302→/error（该 granule 未收录）", "body": body, "ctype": ctype, "final": final}
    if len(body) == 0:
        return {"ok": False, "status": status, "reason": "0 字节（可能缺 Referer 或被拦截）", "body": b"", "ctype": ctype, "final": final}
    if "text/html" in ctype and b"<html" in body[:2000].lower() and b"cloudflare" in body[:4000].lower():
        return {"ok": False, "status": status, "reason": "Cloudflare 挑战页", "body": body, "ctype": ctype, "final": final}

    return {"ok": True, "status": status, "reason": "ok", "body": body, "ctype": ctype, "final": final}


def sniff_ext(ctype: str, kind: str, body: bytes) -> str:
    if body[:4] == b"%PDF":
        return ".pdf"
    if "json" in ctype or body[:1] in (b"{", b"["):
        return ".json"
    if "html" in ctype:
        return ".html"
    return {"pdf": ".pdf", "json": ".json", "html": ".html"}.get(kind, ".bin")


def main() -> int:
    ap = argparse.ArgumentParser(description="按引注下载英文判例原件")
    ap.add_argument("citation", nargs="?", help='引注，如 "400 U.S. 25"')
    ap.add_argument("-o", "--out", default="case_sources", help="输出目录")
    ap.add_argument("--only", default="", help="只取这些来源，逗号分隔（govinfo,loc,cornell,cap）")
    ap.add_argument("--url", default="", help="直接给 URL（配合 --label）")
    ap.add_argument("--label", default="custom", help="--url 模式下的来源标签")
    ap.add_argument("--referer", default="", help="自定义 Referer（WUSTL 等学术站需要）")
    ap.add_argument("--sleep", type=float, default=0.8, help="来源间间隔秒数，避免瞬时限流")
    args = ap.parse_args()

    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)
    manifest: dict = {"created": time.strftime("%Y-%m-%dT%H:%M:%S"), "citation": args.citation or "", "items": []}

    if args.url:
        todo = {args.label: {"url": args.url, "kind": "unknown", "note": "手工指定"}}
    else:
        if not args.citation:
            ap.error("需要引注或 --url")
        m = CITE_RE.match(args.citation)
        if not m:
            ap.error('引注无法解析，应形如 "400 U.S. 25"')
        vol, rep, page = int(m["vol"]), m["rep"], int(m["page"])
        todo = candidates(vol, rep, page)
        if not todo:
            print(f"[!] 判例集缩写 {rep!r} 暂无直构规则。可改用 --url 手工指定，"
                  f"或用 CAP CasesMetadata.json 在卷内查 file_name。", file=sys.stderr)
            return 2
        if args.only:
            keep = {s.strip().lower() for s in args.only.split(",") if s.strip()}
            todo = {k: v for k, v in todo.items() if k in keep}

    for label, spec in todo.items():
        print(f"[*] {label}: {spec['url']}")
        r = fetch(spec["url"], referer=args.referer or None)
        if not r["ok"]:
            print(f"    ✗ {r['reason']}")
            manifest["items"].append({"source": label, "url": spec["url"], "ok": False,
                                      "reason": r["reason"], "status": r["status"], "note": spec["note"]})
            time.sleep(args.sleep)
            continue

        ext = sniff_ext(r["ctype"], spec["kind"], r["body"])
        dest = outdir / f"{label}{ext}"
        dest.write_bytes(r["body"])
        digest = hashlib.sha256(r["body"]).hexdigest()
        print(f"    ✓ {dest.name}  {len(r['body']):,} bytes  sha256={digest[:16]}…")
        manifest["items"].append({"source": label, "url": spec["url"], "final_url": r["final"],
                                  "ok": True, "file": dest.name, "bytes": len(r["body"]),
                                  "content_type": r["ctype"], "sha256": digest, "note": spec["note"]})
        time.sleep(args.sleep)

    mpath = outdir / "manifest.json"
    mpath.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    ok = sum(1 for i in manifest["items"] if i["ok"])
    print(f"\n完成：{ok}/{len(manifest['items'])} 成功 → {mpath}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())