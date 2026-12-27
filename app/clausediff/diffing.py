"""Snapshot diffing for ClauseDiff: structural changes + paragraph/word diff.

Mirrored in convex/lib/diff.ts. Pure functions, deterministic.
"""
from __future__ import annotations

import re

_TOKEN_RE = re.compile(r"\S+\s*")
_MAX_CELLS = 120000


def _push(segs: list[dict], op: str, text: str) -> None:
    if not text:
        return
    if segs and segs[-1]["op"] == op:
        segs[-1]["text"] += text
    else:
        segs.append({"op": op, "text": text})


def word_segments(old: str, new: str) -> list[dict]:
    """Word-level diff as a flat list of {op: same|del|ins, text} segments."""
    ta = _TOKEN_RE.findall(old)
    tb = _TOKEN_RE.findall(new)
    n, m = len(ta), len(tb)
    if n * m > _MAX_CELLS:
        segs: list[dict] = []
        _push(segs, "del", old)
        _push(segs, "ins", new)
        return segs
    la = [t.lower() for t in ta]
    lb = [t.lower() for t in tb]
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        row = dp[i]
        nxt = dp[i + 1]
        ai = la[i]
        for j in range(m - 1, -1, -1):
            if ai == lb[j]:
                row[j] = nxt[j + 1] + 1
            else:
                a = nxt[j]
                b = row[j + 1]
                row[j] = a if a >= b else b
    segs = []
    i = j = 0
    while i < n and j < m:
        if la[i] == lb[j]:
            _push(segs, "same", ta[i])
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            _push(segs, "del", ta[i])
            i += 1
        else:
            _push(segs, "ins", tb[j])
            j += 1
    while i < n:
        _push(segs, "del", ta[i])
        i += 1
    while j < m:
        _push(segs, "ins", tb[j])
        j += 1
    return segs


def _paragraphs(text: str) -> list[str]:
    out = []
    for raw in (text or "").splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if line:
            out.append(line)
    return out


def _line_ops(a: list[str], b: list[str]) -> list[tuple[str, str, str]]:
    """LCS line diff. Returns list of (op, old_line, new_line) with op in same/del/ins."""
    n, m = len(a), len(b)
    if n * m > _MAX_CELLS:
        return [("del", x, "") for x in a] + [("ins", "", y) for y in b]
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        row = dp[i]
        nxt = dp[i + 1]
        ai = a[i]
        for j in range(m - 1, -1, -1):
            if ai == b[j]:
                row[j] = nxt[j + 1] + 1
            else:
                x = nxt[j]
                y = row[j + 1]
                row[j] = x if x >= y else y
    ops: list[tuple[str, str, str]] = []
    i = j = 0
    while i < n and j < m:
        if a[i] == b[j]:
            ops.append(("same", a[i], b[j]))
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            ops.append(("del", a[i], ""))
            i += 1
        else:
            ops.append(("ins", "", b[j]))
            j += 1
    while i < n:
        ops.append(("del", a[i], ""))
        i += 1
    while j < m:
        ops.append(("ins", "", b[j]))
        j += 1
    return ops


def text_diff(old_text: str, new_text: str) -> dict:
    a = _paragraphs(old_text)
    b = _paragraphs(new_text)
    ops = _line_ops(a, b)

    blocks: list[dict] = []
    added = removed = changed = 0

    # group runs of del/ins so a replaced paragraph becomes one "changed" block
    i = 0
    while i < len(ops):
        op, old_line, new_line = ops[i]
        if op == "same":
            i += 1
            continue
        dels: list[str] = []
        inss: list[str] = []
        while i < len(ops) and ops[i][0] != "same":
            if ops[i][0] == "del":
                dels.append(ops[i][1])
            else:
                inss.append(ops[i][2])
            i += 1
        pairs = min(len(dels), len(inss))
        for k in range(pairs):
            segs = word_segments(dels[k], inss[k])
            blocks.append({
                "op": "changed",
                "oldText": dels[k],
                "newText": inss[k],
                "segments": segs,
                "diffWords": sum(1 for s in segs if s["op"] != "same" and s["text"].strip()),
            })
            changed += 1
        for k in range(pairs, len(dels)):
            blocks.append({
                "op": "removed",
                "oldText": dels[k],
                "newText": "",
                "segments": [{"op": "del", "text": dels[k]}],
                "diffWords": len(_TOKEN_RE.findall(dels[k])),
            })
            removed += 1
        for k in range(pairs, len(inss)):
            blocks.append({
                "op": "added",
                "oldText": "",
                "newText": inss[k],
                "segments": [{"op": "ins", "text": inss[k]}],
                "diffWords": len(_TOKEN_RE.findall(inss[k])),
            })
            added += 1

    word_changes = sum(b["diffWords"] for b in blocks)
    return {
        "changed": bool(blocks),
        "blocks": blocks,
        "addedBlocks": added,
        "removedBlocks": removed,
        "changedBlocks": changed,
        "wordChanges": word_changes,
    }


def _finding_map(analysis: dict) -> dict:
    return {f["id"]: f for f in analysis.get("findings", [])}


def structural_changes(prev: dict, curr: dict) -> list[dict]:
    """Compare two analyses (with snapshot text) and list what moved."""
    changes: list[dict] = []
    p_dead = prev.get("analysis", {}).get("deadline") or {}
    c_dead = curr.get("analysis", {}).get("deadline") or {}
    p_primary = p_dead.get("primary")
    c_primary = c_dead.get("primary")
    if (p_primary or {}).get("label") != (c_primary or {}).get("label"):
        before = p_primary["label"] if p_primary else "none"
        after = c_primary["label"] if c_primary else "none"
        detail = "Deadline text changed."
        if p_primary and c_primary and p_primary.get("date") != c_primary.get("date"):
            try:
                import datetime as _dt
                d0 = _dt.date(*[int(x) for x in p_primary["date"].split("-")])
                d1 = _dt.date(*[int(x) for x in c_primary["date"].split("-")])
                delta = (d1 - d0).days
                if delta < 0:
                    n = abs(delta)
                    detail = f"Moved {n} day{'s' if n != 1 else ''} earlier — submit before the new date."
                elif delta > 0:
                    detail = f"Moved {delta} day{'s' if delta != 1 else ''} later."
            except Exception:
                pass
        changes.append({
            "kind": "deadline", "severity": "critical", "label": "Deadline changed",
            "before": before, "after": after, "detail": detail,
        })

    p_ai = prev.get("analysis", {}).get("ai") or {}
    c_ai = curr.get("analysis", {}).get("ai") or {}
    if p_ai.get("status") != c_ai.get("status"):
        changes.append({
            "kind": "ai", "severity": "critical" if c_ai.get("status") == "banned" else "high",
            "label": "AI policy changed",
            "before": p_ai.get("label", "unknown"), "after": c_ai.get("label", "unknown"),
            "detail": "The rules now treat AI tools differently.",
        })

    pm = _finding_map(prev.get("analysis", {}))
    cm = _finding_map(curr.get("analysis", {}))
    for fid, f in cm.items():
        if fid not in pm:
            changes.append({
                "kind": "finding_added", "severity": f["severity"],
                "label": f"New trap: {f['title']}", "before": None, "after": f["severity"],
                "detail": f.get("why", ""),
            })
        elif pm[fid].get("severity") != f.get("severity"):
            changes.append({
                "kind": "finding_changed", "severity": f["severity"],
                "label": f"Risk level changed: {f['title']}",
                "before": pm[fid].get("severity"), "after": f["severity"], "detail": "",
            })
    for fid, f in pm.items():
        if fid not in cm:
            changes.append({
                "kind": "finding_removed", "severity": "info",
                "label": f"No longer flagged: {f['title']}", "before": f.get("severity"), "after": None,
                "detail": "",
            })

    p_score = prev.get("analysis", {}).get("riskScore")
    c_score = curr.get("analysis", {}).get("riskScore")
    if p_score != c_score:
        delta = (c_score or 0) - (p_score or 0)
        changes.append({
            "kind": "score", "severity": "info" if delta <= 0 else "high",
            "label": "Risk score", "before": str(p_score), "after": str(c_score),
            "detail": f"{delta:+d} points",
        })
    return changes


def diff_snapshots(prev: dict, curr: dict) -> dict:
    """prev/curr: {id, fetchedAt, text, analysis}. Returns the diff object."""
    changes = structural_changes(prev, curr)
    tdiff = text_diff(prev.get("text", ""), curr.get("text", ""))
    return {
        "available": True,
        "from": {
            "id": prev["id"], "fetchedAt": prev["fetchedAt"],
            "riskScore": prev["analysis"].get("riskScore"),
            "verdict": prev["analysis"].get("verdict"),
            "verdictLabel": prev["analysis"].get("verdictLabel"),
        },
        "to": {
            "id": curr["id"], "fetchedAt": curr["fetchedAt"],
            "riskScore": curr["analysis"].get("riskScore"),
            "verdict": curr["analysis"].get("verdict"),
            "verdictLabel": curr["analysis"].get("verdictLabel"),
        },
        "scoreDelta": (curr["analysis"].get("riskScore") or 0) - (prev["analysis"].get("riskScore") or 0),
        "changeCount": len(changes),
        "changes": changes,
        "text": tdiff,
    }
