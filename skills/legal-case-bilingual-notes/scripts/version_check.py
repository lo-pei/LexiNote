#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Read, record and auto-bump the skill version（遵循《版本记录规范》）。

Usage:
    python scripts/version_check.py
    python scripts/version_check.py --note "改了什么——为什么"

Rules:
- The skill's source mtime is the newest mtime among SKILL.md, README.md,
  references/*.md, scripts/* and assets/** (files only).
- VERSION.json / CHANGELOG.md are excluded so writing them cannot retrigger a bump.
- If the recorded mtime differs, the patch version is incremented; VERSION.json is
  updated and a new section `## vX.Y.Z — YYYY-MM-DD` is prepended to CHANGELOG.md.
- `--note "改了什么——为什么"` 写入 CHANGELOG 条目（未给时写自动巡检说明）。
"""
import argparse
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_FILE = ROOT / "VERSION.json"
CHANGELOG = ROOT / "CHANGELOG.md"


def tracked_files():
    files = []
    for name in ("SKILL.md", "README.md"):
        p = ROOT / name
        if p.is_file():
            files.append(p)
    for pattern in ("references/*.md", "scripts/*", "assets/**/*"):
        for p in ROOT.glob(pattern):
            if not p.is_file():
                continue
            if "__pycache__" in p.parts or p.suffix == ".pyc":
                continue
            if p.name in ("VERSION", "VERSION.json", "VERSION_HISTORY.md", "CHANGELOG.md"):
                continue
            files.append(p)
    return sorted(set(files))


def fmt(ts):
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")


def load_version():
    if not VERSION_FILE.is_file():
        return None
    try:
        return json.loads(VERSION_FILE.read_text(encoding="utf-8"))
    except Exception:
        return None


def bump(version):
    m = re.match(r"^(\d+)\.(\d+)\.(\d+)$", str(version))
    if not m:
        return "1.0.0"
    major, minor, patch = map(int, m.groups())
    return f"{major}.{minor}.{patch + 1}"


def append_changelog(version, note, checked_at):
    """在 CHANGELOG.md 顶部（首个 ## v 之前）插入 `## vX.Y.Z — YYYY-MM-DD` 小节。"""
    day = checked_at.split(" ")[0]
    entry = f"## v{version} — {day}\n\n- {note}\n\n"
    if not CHANGELOG.is_file():
        CHANGELOG.write_text("# 版本记录（CHANGELOG）\n\n" + entry, encoding="utf-8")
        return
    text = CHANGELOG.read_text(encoding="utf-8")
    idx = text.find("\n## v")
    if idx >= 0:
        text = text[:idx] + "\n" + entry + text[idx:].lstrip("\n")
    else:
        text = text.rstrip() + "\n\n" + entry
    CHANGELOG.write_text(text, encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description="核对并递增 skill 版本")
    ap.add_argument("--note", default="", help='写入 CHANGELOG 的条目：改了什么——为什么')
    args = ap.parse_args()

    files = tracked_files()
    if not files:
        print("ERROR: no tracked skill files found")
        return 1
    skill_mtime_ts = max(os.path.getmtime(p) for p in files)
    skill_mtime = fmt(skill_mtime_ts)
    checked_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    data = load_version()

    if data is None:
        data = {
            "version": "1.0.0",
            "skill_mtime": skill_mtime,
            "updated_at": checked_at,
            "last_checked_at": checked_at,
        }
        append_changelog("1.0.0", args.note or "初始版本", checked_at)
        status = "initialized 1.0.0"
    elif data.get("skill_mtime") != skill_mtime:
        old = data.get("version", "1.0.0")
        new = bump(old)
        data["version"] = new
        data["skill_mtime"] = skill_mtime
        data["updated_at"] = checked_at
        data["last_checked_at"] = checked_at
        note = args.note.strip() or (
            f"自动巡检：检测到 skill 文件更新（mtime {skill_mtime}），由 {old} 递增为 {new}"
        )
        append_changelog(new, note, checked_at)
        status = f"bumped {old} -> {new}"
    else:
        data["last_checked_at"] = checked_at
        status = "unchanged"

    VERSION_FILE.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"skill version {data['version']} | skill last update {skill_mtime} | "
          f"checked {checked_at} | {status}")
    return 0


if __name__ == "__main__":
    sys.exit(main())