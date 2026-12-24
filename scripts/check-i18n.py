#!/usr/bin/env python3
"""Verify zh-CN.json and en-US.json locale catalogs stay in sync across app/ and desktop/."""

from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DIRS = [REPO_ROOT / "app" / "locales", REPO_ROOT / "desktop" / "locales"]


def check_dir(loc_dir: Path) -> int:
    if not loc_dir.is_dir():
        return 0
    zh_path = loc_dir / "zh-CN.json"
    en_path = loc_dir / "en-US.json"
    if not (zh_path.is_file() and en_path.is_file()):
        print(f"[ERROR] Missing locale file in {loc_dir}")
        return 1
    zh = json.loads(zh_path.read_text("utf-8"))
    en = json.loads(en_path.read_text("utf-8"))
    missing_in_en = sorted(set(zh) - set(en))
    missing_in_zh = sorted(set(en) - set(zh))
    if missing_in_en or missing_in_zh:
        if missing_in_en:
            print(f"[ERROR] {en_path} missing keys: {missing_in_en}")
        if missing_in_zh:
            print(f"[ERROR] {zh_path} missing keys: {missing_in_zh}")
        return 1
    print(f"[OK] {loc_dir.relative_to(REPO_ROOT)}: {len(zh)} keys synced")
    return 0


def main() -> int:
    rc = 0
    for d in DIRS:
        rc |= check_dir(d)
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
