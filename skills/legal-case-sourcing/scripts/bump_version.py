# -*- coding: utf-8 -*-
"""版本号递增 + 变更记录写入（三段式 X.Y.Z，遵循《版本记录规范》）。

用法
----
    python scripts/bump_version.py minor "改了什么——为什么"
    python scripts/bump_version.py patch "修 fetch_case.py 的 302 判定——误把错误页当成功"
    python scripts/bump_version.py major "重构交付档位——A/B/C 改为 A/B/C/D"
    python scripts/bump_version.py --show

只做两件事，且两件必须同时发生：
  1. 改写 SKILL.md frontmatter 里的 `version: "x.y.z"`（minor/major 时低位归零）
  2. 在 CHANGELOG.md 顶部插入新条目 `## vX.Y.Z — YYYY-MM-DD`（摘要按「改了什么——为什么」书写）

版本号与变更记录一旦分家，下一次改的人就无从判断「这版到底改了什么」。
"""
from __future__ import annotations

import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / "SKILL.md"
LOG = ROOT / "CHANGELOG.md"
VER_RE = re.compile(r'^(version:\s*")(\d+)\.(\d+)\.(\d+)(")', re.M)


def read_version() -> tuple[int, int, int]:
    m = VER_RE.search(SKILL.read_text(encoding="utf-8"))
    if not m:
        raise SystemExit('SKILL.md 的 frontmatter 里没有三段式 version 字段（应为 version: "1.0.0"）')
    return int(m.group(2)), int(m.group(3)), int(m.group(4))


def bump(kind: str) -> tuple[int, int, int]:
    major, minor, patch = read_version()
    if kind == "major":
        return major + 1, 0, 0
    if kind == "patch":
        return major, minor, patch + 1
    return major, minor + 1, 0


def write_version(major: int, minor: int, patch: int) -> None:
    text = SKILL.read_text(encoding="utf-8")
    text = VER_RE.sub(rf'\g<1>{major}.{minor}.{patch}\g<5>', text, count=1)
    SKILL.write_text(text, encoding="utf-8")


def write_log(major: int, minor: int, patch: int, note: str) -> None:
    text = LOG.read_text(encoding="utf-8")
    entry = f"## v{major}.{minor}.{patch} — {date.today().isoformat()}\n\n- {note}\n\n"
    idx = text.find("\n## v")
    if idx >= 0:
        text = text[:idx] + "\n" + entry + text[idx:].lstrip("\n")
    else:
        text = text.rstrip() + "\n\n" + entry
    LOG.write_text(text, encoding="utf-8")


def main() -> None:
    args = [a for a in sys.argv[1:]]
    if not args or args[0] in ("--show", "-s"):
        major, minor, patch = read_version()
        print(f"当前版本 v{major}.{minor}.{patch}")
        return

    kind = args[0] if args[0] in ("major", "minor", "patch") else "minor"
    rest = args[1:] if args[0] in ("major", "minor", "patch") else args
    note = " ".join(rest).strip()
    if not note:
        raise SystemExit('必须写变更摘要：改了什么——为什么。例如：bump_version.py minor "新增 X——为了让 Y"')

    major, minor, patch = bump(kind)
    write_version(major, minor, patch)
    write_log(major, minor, patch, note)
    print(f"已更新到 v{major}.{minor}.{patch}：{note}")


if __name__ == "__main__":
    main()