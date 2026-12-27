"""Deterministic deadline extraction and time-zone conversion for ClauseDiff.

No external libraries, no LLM. The same rules are mirrored in
convex/lib/deadline.ts. Offsets use standard time; daylight-saving zones are
not adjusted (the UI says so next to every converted time).
"""
from __future__ import annotations

import datetime as _dt
import re

# Standard-time offsets in minutes from UTC. Only tokens that are unambiguous
# enough for a rule engine are included.
TZ_OFFSETS = {
    "PT": -480,
    "PST": -480,
    "PDT": -420,
    "MT": -420,
    "MST": -420,
    "MDT": -360,
    "ET": -300,
    "EST": -300,
    "EDT": -240,
    "UTC": 0,
    "GMT": 0,
    "CET": 60,
    "CEST": 120,
    "JST": 540,
    "KST": 540,
    "AEST": 600,
    "AEDT": 660,
}

_TZ_KEYS = sorted(TZ_OFFSETS.keys(), key=len, reverse=True)
_TZ_RE = re.compile(r"\b(" + "|".join(_TZ_KEYS) + r")\b", re.IGNORECASE)

_MONTHS = {
    "january": 1, "jan": 1,
    "february": 2, "feb": 2,
    "march": 3, "mar": 3,
    "april": 4, "apr": 4,
    "may": 5,
    "june": 6, "jun": 6,
    "july": 7, "jul": 7,
    "august": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10,
    "november": 11, "nov": 11,
    "december": 12, "dec": 12,
}
_MONTH_ALT = (
    "January|February|March|April|May|June|July|August|September|October|"
    "November|December|Sept|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec"
)
_MONTH_SHORT = {
    1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May", 6: "Jun",
    7: "Jul", 8: "Aug", 9: "Sep", 10: "Oct", 11: "Nov", 12: "Dec",
}

_DATE_PATTERNS = [
    # 2027-02-28 / 2027.2.28 / 2027/02/28
    ("iso", re.compile(r"(?<!\d)(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])(?!\d)")),
    # 15 February 2027 / 15 Feb 2027
    ("dmy", re.compile(r"(?<!\d)(\d{1,2})\s+(" + _MONTH_ALT + r")\b\.?,?\s+(20\d{2})(?!\d)", re.IGNORECASE)),
    # February 15, 2027 / Feb 15 2027 / January 15, 2027
    ("mdy", re.compile(r"\b(" + _MONTH_ALT + r")\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})(?!\d)", re.IGNORECASE)),
    # 2027년 2월 28일
    ("ko", re.compile(r"(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일")),
    # 2027年2月28日
    ("cjk", re.compile(r"(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日")),
]

_TIME_AMPM_RE = re.compile(r"(?<!\d)(\d{1,2})(?::([0-5]\d))?\s*(AM|PM|am|pm)\.?", re.IGNORECASE)
_TIME_24_RE = re.compile(r"(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)")


def _parse_date(kind: str, groups: tuple[str, ...]) -> tuple[int, int, int] | None:
    try:
        if kind == "iso":
            y, m, d = int(groups[0]), int(groups[1]), int(groups[2])
        elif kind == "dmy":
            d, m, y = int(groups[0]), _MONTHS[groups[1].lower()], int(groups[2])
        elif kind == "mdy":
            m, d, y = _MONTHS[groups[0].lower()], int(groups[1]), int(groups[2])
        else:  # ko / cjk
            y, m, d = int(groups[0]), int(groups[1]), int(groups[2])
        _dt.date(y, m, d)  # calendar validation
        return y, m, d
    except (ValueError, KeyError):
        return None


def _find_dates(sentence: str) -> list[dict]:
    found: list[dict] = []
    for kind, rx in _DATE_PATTERNS:
        for m in rx.finditer(sentence):
            parsed = _parse_date(kind, m.groups())
            if not parsed:
                continue
            found.append({
                "start": m.start(), "end": m.end(),
                "ymd": parsed, "text": m.group(0).strip(),
            })
    found.sort(key=lambda x: (x["start"], -(x["end"] - x["start"])))
    # drop overlapping matches (keep the earliest / longest)
    deduped: list[dict] = []
    for item in found:
        if deduped and item["start"] < deduped[-1]["end"]:
            continue
        deduped.append(item)
    return deduped


def _nearest(matches: list[re.Match], start: int, end: int) -> re.Match | None:
    if not matches:
        return None

    def dist(m: re.Match) -> int:
        if m.end() <= start:
            return start - m.end()
        if m.start() >= end:
            return m.start() - end
        return 0

    return min(matches, key=dist)


def _find_time(sentence: str, start: int, end: int) -> tuple[str | None, str | None]:
    """Return (HH:MM 24h, raw text) for the time nearest to the date span."""
    candidates: list[tuple[re.Match, str, str]] = []
    for m in _TIME_AMPM_RE.finditer(sentence):
        h = int(m.group(1))
        mi = int(m.group(2)) if m.group(2) else 0
        if h < 1 or h > 12:
            continue
        ampm = m.group(3).upper()
        h24 = (h % 12) + (12 if ampm == "PM" else 0)
        candidates.append((m, f"{h24:02d}:{mi:02d}", m.group(0).strip()))
    for m in _TIME_24_RE.finditer(sentence):
        # skip a 24h match that sits inside an AM/PM match
        if any(c[0].start() <= m.start() < c[0].end() for c in candidates):
            continue
        candidates.append((m, f"{int(m.group(1)):02d}:{m.group(2)}", m.group(0).strip()))
    if not candidates:
        return None, None
    best = min(candidates, key=lambda c: _span_dist(c[0], start, end))
    return best[1], best[2]


def _span_dist(m: re.Match, start: int, end: int) -> int:
    if m.end() <= start:
        return start - m.end()
    if m.start() >= end:
        return m.start() - end
    return 0


def _fmt_date(y: int, m: int, d: int) -> str:
    return f"{d} {_MONTH_SHORT[m]} {y}"


def _fmt_kst(utc: _dt.datetime) -> str:
    kst = utc + _dt.timedelta(hours=9)
    return f"{kst.day} {_MONTH_SHORT[kst.month]} {kst.year}, {kst.hour:02d}:{kst.minute:02d} KST"


def extract_deadlines(sentences: list[str], keywords: list[str]) -> list[dict]:
    """Find date-bearing deadline sentences and convert their times.

    Each returned record is unique by (date, time, tz) and keeps the first
    sentence it was seen in.
    """
    kw_rx = [re.compile(k, re.IGNORECASE) for k in keywords]
    records: list[dict] = []
    seen: set[tuple] = set()
    for s in sentences:
        if not any(rx.search(s) for rx in kw_rx):
            continue
        for dm in _find_dates(s):
            y, m, d = dm["ymd"]
            time_hhmm, time_raw = _find_time(s, dm["start"], dm["end"])
            tz_match = _nearest(list(_TZ_RE.finditer(s)), dm["start"], dm["end"])
            tz = tz_match.group(1).upper() if tz_match else None
            key = (y, m, d, time_hhmm, tz)
            if key in seen:
                continue
            seen.add(key)

            iso_utc = None
            kst_human = None
            if time_hhmm and tz:
                hh, mm = int(time_hhmm[:2]), int(time_hhmm[3:])
                local = _dt.datetime(y, m, d, hh, mm) - _dt.timedelta(minutes=TZ_OFFSETS[tz])
                iso_utc = local.strftime("%Y-%m-%dT%H:%MZ")
                kst_human = _fmt_kst(local)

            label = _fmt_date(y, m, d)
            if time_hhmm:
                label += f", {time_hhmm}" + (f" {tz}" if tz else "")

            raw = dm["text"]
            if time_raw:
                raw += f" {time_raw}"
            if tz:
                raw += f" {tz}"

            records.append({
                "date": f"{y:04d}-{m:02d}-{d:02d}",
                "dateNum": [y, m, d],
                "time": time_hhmm,
                "tz": tz,
                "label": label,
                "raw": raw,
                "isoUtc": iso_utc,
                "kst": kst_human,
                "sentence": s if len(s) <= 260 else s[:257] + "...",
                "dateText": dm["text"],
            })
    return records


def summarize_deadline(sentences: list[str], keywords: list[str], now_utc: _dt.datetime) -> dict:
    records = extract_deadlines(sentences, keywords)
    if not records:
        return {"found": False, "primary": None, "all": [], "conflict": False, "dates": [], "note": "", "daysLeft": None}

    def sort_key(r: dict):
        return (r["date"], r["time"] or "00:00")

    ordered = sorted(records, key=sort_key)
    primary = dict(ordered[0])
    distinct_dates = sorted({r["date"] for r in records})
    conflict = len(distinct_dates) > 1

    # days left, counted from today's date in KST against the deadline date
    y, m, d = primary["dateNum"]
    today_kst = (now_utc + _dt.timedelta(hours=9)).date()
    days_left = (_dt.date(y, m, d) - today_kst).days
    primary["daysLeft"] = days_left

    labels = [r["label"] for r in ordered]
    if conflict:
        note = (
            f"{len(distinct_dates)} different deadlines appear in the text: "
            + ", ".join(labels)
            + f". Submit before the earliest ({primary['label']})."
        )
    elif primary["isoUtc"]:
        note = f"{primary['label']} converts to {primary['kst']} (standard-time offset)."
    elif primary["time"] and not primary["tz"]:
        note = "A time is given but no time zone. Confirm which zone the organiser means."
    else:
        note = "Date only, with no time or time zone stated."

    return {
        "found": True,
        "primary": primary,
        "all": ordered,
        "conflict": conflict,
        "dates": distinct_dates,
        "note": note,
        "daysLeft": days_left,
    }
