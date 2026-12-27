"""ClauseDiff deterministic rule engine (Python reference implementation).

analyze(text, title, now_utc) -> analysis dict.
No network, no LLM, no randomness: the same text always yields the same JSON.
convex/lib/analyzer.ts mirrors this file; tools/sync_rules.py keeps rules.ts
generated from rules.json identical to what this module loads.
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import re
from functools import lru_cache

from . import deadline as _deadline

ENGINE_VERSION = "1.0.0"
QUOTE_MAX = 260

_RULES_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules.json")


@lru_cache(maxsize=1)
def load_rules() -> dict:
    with open(_RULES_PATH, encoding="utf-8") as fh:
        return json.load(fh)


_SENTENCE_SPLIT = re.compile(r"(?<=[.!?。！？])\s+")


def split_sentences(text: str) -> list[str]:
    out: list[str] = []
    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        line = re.sub(r"^#{1,6}\s+", "", line)
        line = re.sub(r"^[-*+]\s+", "", line)
        line = re.sub(r"^>\s*", "", line)
        for piece in _SENTENCE_SPLIT.split(line):
            s = re.sub(r"\s+", " ", piece).strip()
            if s:
                out.append(s)
    return out


def _clip(s: str, limit: int = QUOTE_MAX) -> str:
    s = s.strip()
    return s if len(s) <= limit else s[: limit - 3] + "..."


@lru_cache(maxsize=1)
def _compiled() -> dict:
    """Compile every regex once. Separate cache so load_rules() stays plain."""
    spec = load_rules()
    rx = {"rules": [], "positives": []}
    for r in spec["rules"]:
        rx["rules"].append({
            "rule": r,
            "patterns": [re.compile(p, re.IGNORECASE) for p in r.get("patterns", [])],
            "negate": [re.compile(p, re.IGNORECASE) for p in r.get("negate", [])],
        })
    for p in spec.get("positives", []):
        rx["positives"].append({
            "positive": p,
            "patterns": [re.compile(x, re.IGNORECASE) for x in p.get("patterns", [])],
            "negate": [re.compile(x, re.IGNORECASE) for x in p.get("negate", [])],
        })
    ai = spec["aiPolicy"]
    rx["ai"] = {
        "context": [re.compile(p, re.IGNORECASE) for p in ai["context"]],
        "banned": [re.compile(p, re.IGNORECASE) for p in ai["banned"]],
        "declare": [re.compile(p, re.IGNORECASE) for p in ai["declare"]],
        "allow": [re.compile(p, re.IGNORECASE) for p in ai["allow"]],
    }
    pi = spec["payoutIntl"]
    rx["payoutIntl"] = {
        "payoutContext": [re.compile(p, re.IGNORECASE) for p in pi["payoutContext"]],
        "paymentDetail": [re.compile(p, re.IGNORECASE) for p in pi["paymentDetail"]],
    }
    return rx


def _first_pattern_hit(patterns: list[re.Pattern], negate: list[re.Pattern], sentences: list[str]):
    """First (sentence, match) where a pattern fires and no negate pattern sits next to it.

    Patterns are tried in rulebook order (strongest signal first), then by sentence.
    """
    for pat in patterns:
        for s in sentences:
            m = pat.search(s)
            if not m:
                continue
            lo = max(0, m.start() - 40)
            hi = min(len(s), m.end() + 20)
            negated = False
            for neg in negate:
                for nm in neg.finditer(s):
                    if nm.end() > lo and nm.start() < hi:
                        negated = True
                        break
                if negated:
                    break
            if not negated:
                return s, m
    return None, None


# ---- engine-level findings (weights live here, mirrored in analyzer.ts) ----

def _engine_finding(fid: str, category: str, severity: str, weight: int, title: str,
                    why: str, question: str, quote: str | None, match: str | None) -> dict:
    return {
        "id": fid,
        "category": category,
        "severity": severity,
        "weight": weight,
        "title": title,
        "why": why,
        "question": question,
        "quote": quote,
        "match": match,
        "source": "engine",
    }


def _analyze_ai(sentences: list[str], rx: dict) -> tuple[list[dict], dict, dict | None]:
    ai = rx["ai"]
    hits = {"banned": None, "declare": None, "allow": None}
    mention = None
    for s in sentences:
        if not any(p.search(s) for p in ai["context"]):
            continue
        if mention is None:
            mention = s
        if hits["banned"] is None:
            for p in ai["banned"]:
                m = p.search(s)
                if m:
                    hits["banned"] = (s, m.group(0))
                    break
        if hits["declare"] is None:
            for p in ai["declare"]:
                m = p.search(s)
                if m:
                    hits["declare"] = (s, m.group(0))
                    break
        if hits["allow"] is None:
            for p in ai["allow"]:
                m = p.search(s)
                if m:
                    hits["allow"] = (s, m.group(0))
                    break

    findings: list[dict] = []
    positive = None

    if hits["banned"] is not None:
        s, match = hits["banned"]
        findings.append(_engine_finding(
            "ai_banned", "ai", "critical", 30,
            "AI is banned or pushed into a separate award",
            "The rules exclude AI-made work from the main prize. AI work may only compete for a separate or smaller award, or not at all.",
            "May a work built mostly with AI tools enter the main award, and if not, which award can it enter?",
            _clip(s), match,
        ))
        status, label = "banned", "Banned in the main category"
    elif hits["declare"] is not None:
        s, match = hits["declare"]
        status, label = "declare", "Allowed only if declared"
    elif hits["allow"] is not None:
        s, match = hits["allow"]
        status, label = "allowed", "Allowed"
    elif mention is not None:
        status, label = "unclear", "Mentioned, no clear rule"
    else:
        status, label = "none", "No AI clause found"

    if hits["declare"] is not None and hits["banned"] is None:
        s, match = hits["declare"]
        findings.append(_engine_finding(
            "ai_declare_required", "ai", "medium", 10,
            "AI use must be declared",
            "You can use AI tools, but the entry form or submission must say how and where you used them. Missing this can get you disqualified.",
            "What level of AI use must be declared, and in what format?",
            _clip(s), match,
        ))
    elif hits["declare"] is not None and hits["banned"] is not None:
        s, match = hits["declare"]
        findings.append(_engine_finding(
            "ai_declare_required", "ai", "medium", 10,
            "Partial AI use must be declared",
            "Even where AI is barred from the main category, partial use has to be declared in the form.",
            "What level of AI use must be declared, and in what format?",
            _clip(s), match,
        ))
    elif status == "unclear":
        findings.append(_engine_finding(
            "ai_unclear", "ai", "medium", 8,
            "AI is mentioned, but the rule is unclear",
            "AI appears in the rules without a clear yes or no. Absence of a ban is not permission.",
            "Are AI tools allowed, and must their use be disclosed?",
            _clip(mention), None,
        ))
    elif status == "none":
        findings.append(_engine_finding(
            "ai_unmentioned", "ai", "medium", 8,
            "No AI clause found",
            "The rules never mention AI tools. Absence is not permission — ask before you build with AI.",
            "Are AI tools allowed in this event, and must their use be disclosed?",
            None, None,
        ))

    if status in ("declare", "allowed"):
        src = hits["declare"] if status == "declare" else hits["allow"]
        positive = {
            "id": "ai_allowed",
            "category": "ai",
            "label": "AI tools allowed (must declare)" if status == "declare" else "AI tools allowed",
            "quote": _clip(src[0]),
            "match": src[1],
        }

    quote = None
    for key in ("banned", "declare", "allow"):
        if hits[key] is not None:
            quote = _clip(hits[key][0])
            break
    if quote is None and mention is not None:
        quote = _clip(mention)
    ai_info = {"status": status, "label": label, "quote": quote}
    return findings, ai_info, positive


def _analyze_payout_intl(sentences: list[str], rx: dict, worldwide_hit, positives: list[dict]) -> list[dict]:
    spec = load_rules()
    find_text = "\n".join(sentences)
    payout_sent = None
    for s in sentences:
        if any(p.search(s) for p in rx["payoutIntl"]["payoutContext"]):
            payout_sent = s
            break
    if payout_sent is None:
        return []
    is_worldwide = worldwide_hit is not None
    if not is_worldwide:
        # also accept "everywhere / worldwide / all countries" phrasing outside the positive rule
        is_worldwide = bool(re.search(r"\b(?:worldwide|everywhere|all countries|around the world)\b", find_text, re.IGNORECASE))
    if not is_worldwide:
        return []
    if any(p.search(find_text) for p in rx["payoutIntl"]["paymentDetail"]):
        return []
    return [_engine_finding(
        "payout_intl_unclear", "payout", "medium", 8,
        "Payment to overseas winners is not explained",
        "The call is open worldwide but never says how a prize reaches a winner abroad — bank transfer, card or courier.",
        "How is the prize paid to a winner living abroad (currency, method, fees), and what taxes apply?",
        _clip(payout_sent), None,
    )]


def make_draft(title: str, findings: list[dict]) -> dict | None:
    seen: list[str] = []
    for f in findings:
        q = (f.get("question") or "").strip()
        if q and q not in seen:
            seen.append(q)
    if not seen:
        return None
    questions = seen[:7]
    name = (title or "this call").strip()
    lines = [
        "Hello,",
        "",
        f"I am preparing an entry for {name} and would like to confirm a few points in the rules before I start:",
        "",
    ]
    for i, q in enumerate(questions, 1):
        lines.append(f"{i}. {q}")
    lines += ["", "Could you confirm these points in writing? Thank you."]
    return {
        "subject": f"{name} — questions before I enter",
        "body": "\n".join(lines),
    }


def analyze(text: str, title: str = "", now_utc: _dt.datetime | None = None) -> dict:
    spec = load_rules()
    rx = _compiled()
    if now_utc is None:
        now_utc = _dt.datetime.now(_dt.timezone.utc)
    sentences = split_sentences(text)

    findings: list[dict] = []

    # 1) rulebook
    for entry in rx["rules"]:
        rule = entry["rule"]
        s, m = _first_pattern_hit(entry["patterns"], entry["negate"], sentences)
        if s is None:
            continue
        findings.append({
            "id": rule["id"],
            "category": rule["category"],
            "severity": rule["severity"],
            "weight": rule["weight"],
            "title": rule["title"],
            "why": rule["why"],
            "question": rule["question"],
            "quote": _clip(s),
            "match": m.group(0),
            "source": "rule",
        })

    # 2) positives (collected before payout-intl so worldwide status is known)
    positives: list[dict] = []
    worldwide_hit = None
    for entry in rx["positives"]:
        pos = entry["positive"]
        s, m = _first_pattern_hit(entry["patterns"], entry["negate"], sentences)
        if s is None:
            continue
        item = {
            "id": pos["id"],
            "category": pos["category"],
            "label": pos["label"],
            "quote": _clip(s),
            "match": m.group(0),
        }
        positives.append(item)
        if pos["id"] == "elig_worldwide":
            worldwide_hit = item

    # 3) AI policy
    ai_findings, ai_info, ai_positive = _analyze_ai(sentences, rx)
    findings.extend(ai_findings)
    if ai_positive is not None:
        positives.insert(0, ai_positive)

    # 4) deadline
    deadline_info = _deadline.summarize_deadline(sentences, spec["deadline"]["keywords"], now_utc)
    if not deadline_info["found"]:
        findings.append(_engine_finding(
            "deadline_missing", "deadline", "medium", 6,
            "No deadline found",
            "No date-bearing deadline sentence was found. It may be on another page — check the application form too.",
            "What is the exact submission deadline, including the time zone?",
            None, None,
        ))
    elif deadline_info["conflict"]:
        quotes = [r["sentence"] for r in deadline_info["all"]]
        joined = " ".join(quotes)
        findings.append(_engine_finding(
            "deadline_conflict", "deadline", "critical", 20,
            "Conflicting deadlines in the same document",
            deadline_info["note"],
            "Which deadline is final, and at what time and time zone? Will you confirm it in writing?",
            _clip(joined, 300),
            " / ".join(r["label"] for r in deadline_info["all"]),
        ))

    # 5) overseas payment not explained
    findings.extend(_analyze_payout_intl(sentences, rx, worldwide_hit, positives))

    # sort: severity rank desc, weight desc, id
    sev_rank = {k: v["rank"] for k, v in spec["severities"].items()}
    findings.sort(key=lambda f: (-sev_rank.get(f["severity"], 0), -f["weight"], f["id"]))

    total = min(spec["maxScore"], sum(int(f["weight"]) for f in findings))
    verdict = spec["verdicts"][-1]
    for v in spec["verdicts"]:
        if total >= v["min"]:
            verdict = v
            break

    counts = {"critical": 0, "high": 0, "medium": 0, "low": 0, "info": 0, "total": len(findings)}
    for f in findings:
        counts[f["severity"]] = counts.get(f["severity"], 0) + 1

    draft = make_draft(title, findings)

    return {
        "engine": {"version": spec["version"], "name": spec["name"], "rules": len(spec["rules"]), "llm": "none"},
        "riskScore": total,
        "verdict": verdict["key"],
        "verdictLabel": verdict["label"],
        "verdictLine": verdict["line"],
        "counts": counts,
        "findings": findings,
        "positives": positives,
        "deadline": deadline_info,
        "ai": ai_info,
        "draft": draft,
        "categories": spec["categories"],
        "severities": spec["severities"],
        "analyzedAt": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
