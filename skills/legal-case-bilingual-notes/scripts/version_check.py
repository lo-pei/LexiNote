#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Read, record and auto-bump the skill version.

Usage:
    python scripts/version_check.py

Rules:
- The skill's source mtime is the newest mtime among SKILL.md, README.md,
  references/*.md, scripts/* and assets/** (files only).
- VERSION / VERSION_HISTORY.md are excluded so writing them cannot retrigger a bump.
- If the recorded mtime differs, the patch version is incremented and a row is
  appended to VERSION_HISTORY.md.
"""
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_FILE = ROOT / "VERSION"
HISTORY_FILE = ROOT / "VERSION_HISTORY.md"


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
            if p.name in ("VERSION", "VERSION_HISTORY.md"):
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


def append_history(version, skill_mtime, checked_at, note):
    header = (
        "| 版本 | skill 最后更新时间 | 核对时间 | 说明 |\n"
        "| :--- | :--- | :--- | :--- |\n"
    )
    row = f"| {version} | {skill_mtime} | {checked_at} | {note} |\n"
    if not HISTORY_FILE.is_file():
        HISTORY_FILE.write_text("# 版本历史\n\n" + header + row, encoding="utf-8")
        return
    text = HISTORY_FILE.read_text(encoding="utf-8")
    if "| 版本 |" not in text:
        text = text.rstrip() + "\n\n" + header
    HISTORY_FILE.write_text(text.rstrip() + "\n" + row, encoding="utf-8")


def main():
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
        append_history("1.0.0", skill_mtime, checked_at, "初始版本")
        status = "initialized 1.0.0"
    elif data.get("skill_mtime") != skill_mtime:
        old = data.get("version", "1.0.0")
        new = bump(old)
        data["version"] = new
        data["skill_mtime"] = skill_mtime
        data["updated_at"] = checked_at
        data["last_checked_at"] = checked_at
        append_history(new, skill_mtime, checked_at,
                       f"检测到 skill 更新时间变化，由 {old} 自动递增")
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
