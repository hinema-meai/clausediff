#!/usr/bin/env python3
"""Print the Python engine's analysis + diff for the bundled samples as JSON.

Used by scripts/parity-check.mjs to prove convex/lib/analyzer.ts (TypeScript)
and app/clausediff/engine.py (Python) produce the same output.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.dirname(HERE)
sys.path.insert(0, APP_DIR)

from clausediff import diffing, engine, seeding  # noqa: E402

NOW = dt.datetime(2026, 12, 27, 1, 20, 0, tzinfo=dt.timezone.utc)
FILES = [
    ("northern-lights-a", "northern-lights-2027-a.md", "Northern Lights Short Film Festival 2027"),
    ("northern-lights-b", "northern-lights-2027-b.md", "Northern Lights Short Film Festival 2027"),
    ("civic-grant", "civic-tech-grant-2027.md", "Civic Tech Impact Grant 2027"),
    ("build-break", "build-break-2026.md", "Build Break 2026 (Convex.dev) — event terms"),
]


def main() -> int:
    analyses = {}
    texts = {}
    for key, fname, title in FILES:
        text = seeding.read_sample(fname)
        texts[key] = text
        analyses[key] = engine.analyze(text, title=title, now_utc=NOW)
    diff = diffing.diff_snapshots(
        {"id": "a", "fetchedAt": "2026-12-20T09:00:00Z", "text": texts["northern-lights-a"], "analysis": analyses["northern-lights-a"]},
        {"id": "b", "fetchedAt": "2026-12-27T00:52:00Z", "text": texts["northern-lights-b"], "analysis": analyses["northern-lights-b"]},
    )
    json.dump({"analyses": analyses, "diff": diff}, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
