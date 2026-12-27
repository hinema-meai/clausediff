"""SQLite-backed (or in-memory) store for ClauseDiff.

Table names and field names mirror convex/schema.ts so the local demo and the
Convex deployment behave the same. A mutation listener feeds the local
Server-Sent-Events stream (the local stand-in for Convex reactive queries).
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import sqlite3
import threading
import uuid

from . import engine
from . import seeding
from .diffing import diff_snapshots

_SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  analysis_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS snapshots_by_doc ON snapshots(document_id, seq);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  document_id TEXT,
  category TEXT NOT NULL,
  note TEXT NOT NULL,
  alias TEXT NOT NULL DEFAULT 'Anonymous',
  confirm_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_by_created ON reports(created_at);
"""

MAX_TEXT_CHARS = 60000
MAX_NOTE_CHARS = 280
MAX_ALIAS_CHARS = 24


def _iso(dt: _dt.datetime) -> str:
    return dt.astimezone(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_iso(s: str) -> _dt.datetime:
    return _dt.datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=_dt.timezone.utc)


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _live_days_left(analysis: dict, now: _dt.datetime) -> int | None:
    dead = analysis.get("deadline") or {}
    primary = dead.get("primary")
    if not primary:
        return None
    y, m, d = [int(x) for x in primary["date"].split("-")]
    today_kst = (now + _dt.timedelta(hours=9)).date()
    return (_dt.date(y, m, d) - today_kst).days


def _with_live(analysis: dict, now: _dt.datetime) -> dict:
    out = dict(analysis)
    dead = dict(analysis.get("deadline") or {})
    if dead.get("primary"):
        primary = dict(dead["primary"])
        primary["daysLeft"] = _live_days_left(analysis, now)
        dead["primary"] = primary
        dead["daysLeft"] = primary["daysLeft"]
    out["deadline"] = dead
    return out


def _deadline_summary(analysis: dict, now: _dt.datetime) -> dict:
    dead = analysis.get("deadline") or {}
    primary = dead.get("primary")
    return {
        "found": bool(dead.get("found")),
        "conflict": bool(dead.get("conflict")),
        "label": primary.get("label") if primary else None,
        "kst": primary.get("kst") if primary else None,
        "date": primary.get("date") if primary else None,
        "daysLeft": _live_days_left(analysis, now),
        "note": dead.get("note") or "",
    }


class Store:
    def __init__(self, db_path: str = ":memory:", auto_seed: bool = True):
        self.db_path = db_path
        self.memory = db_path == ":memory:"
        if not self.memory:
            parent = os.path.dirname(os.path.abspath(db_path))
            os.makedirs(parent, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.executescript(_SCHEMA)
        self._conn.commit()
        self._listeners: list = []
        if auto_seed and self.is_empty():
            self._seed()

    # ---- listeners (local realtime) ----
    def add_listener(self, fn) -> None:
        self._listeners.append(fn)

    def _emit(self, event_type: str, payload: dict | None = None) -> None:
        for fn in list(self._listeners):
            try:
                fn(event_type, payload or {})
            except Exception:
                pass

    # ---- schema helpers ----
    def close(self) -> None:
        self._conn.close()

    def is_empty(self) -> bool:
        row = self._conn.execute("SELECT COUNT(*) AS n FROM documents").fetchone()
        return int(row["n"]) == 0

    def reset(self, now: _dt.datetime | None = None) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM reports")
            self._conn.execute("DELETE FROM snapshots")
            self._conn.execute("DELETE FROM documents")
            self._conn.commit()
            self._seed()
        self._emit("reset", {})

    def _seed(self) -> None:
        for doc in seeding.seed_documents():
            with self._lock:
                self._conn.execute(
                    "INSERT INTO documents (id, title, url, source, created_at, updated_at) VALUES (?,?,?,?,?,?)",
                    (doc["id"], doc["title"], doc["url"], doc["source"],
                     doc["snapshots"][0]["fetchedAt"], doc["snapshots"][-1]["fetchedAt"]),
                )
                for seq, snap in enumerate(doc["snapshots"], 1):
                    text = seeding.read_sample(snap["file"])
                    when = _parse_iso(snap["fetchedAt"])
                    analysis = engine.analyze(text, title=doc["title"], now_utc=when)
                    self._conn.execute(
                        "INSERT INTO snapshots (id, document_id, seq, text, sha256, fetched_at, analysis_json) VALUES (?,?,?,?,?,?,?)",
                        (snap["id"], doc["id"], seq, text, _sha(text), snap["fetchedAt"],
                         json.dumps(analysis, ensure_ascii=False)),
                    )
                self._conn.commit()
        for rep in seeding.seed_reports():
            with self._lock:
                self._conn.execute(
                    "INSERT INTO reports (id, document_id, category, note, alias, confirm_count, created_at) VALUES (?,?,?,?,?,?,?)",
                    (rep["id"], rep["document_id"], rep["category"], rep["note"], rep["alias"],
                     rep["confirm_count"], rep["created_at"]),
                )
                self._conn.commit()

    # ---- reads ----
    def _snapshots(self, doc_id: str) -> list[sqlite3.Row]:
        return list(self._conn.execute(
            "SELECT * FROM snapshots WHERE document_id = ? ORDER BY seq ASC", (doc_id,)
        ).fetchall())

    def _report_row(self, row: sqlite3.Row, doc_titles: dict | None = None) -> dict:
        title = None
        if row["document_id"]:
            if doc_titles is not None:
                title = doc_titles.get(row["document_id"])
            else:
                r = self._conn.execute("SELECT title FROM documents WHERE id = ?", (row["document_id"],)).fetchone()
                title = r["title"] if r else None
        return {
            "id": row["id"],
            "documentId": row["document_id"],
            "documentTitle": title,
            "category": row["category"],
            "note": row["note"],
            "alias": row["alias"],
            "confirmCount": int(row["confirm_count"]),
            "createdAt": row["created_at"],
        }

    def list_reports(self, limit: int = 50) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM reports ORDER BY created_at DESC, id ASC LIMIT ?", (int(limit),)
            ).fetchall()
            titles = {r["id"]: r["title"] for r in self._conn.execute("SELECT id, title FROM documents")}
        return [self._report_row(r, titles) for r in rows]

    def reports_for(self, doc_id: str) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM reports WHERE document_id = ? ORDER BY created_at DESC, id ASC", (doc_id,)
            ).fetchall()
        return [self._report_row(r) for r in rows]

    def list_documents(self, now: _dt.datetime | None = None) -> list[dict]:
        now = now or _dt.datetime.now(_dt.timezone.utc)
        with self._lock:
            docs = list(self._conn.execute("SELECT * FROM documents").fetchall())
            out = []
            for d in docs:
                snaps = self._snapshots(d["id"])
                if not snaps:
                    continue
                latest = snaps[-1]
                curr_a = json.loads(latest["analysis_json"])
                prev = snaps[-2] if len(snaps) > 1 else None
                prev_a = json.loads(prev["analysis_json"]) if prev else None
                changed = bool(
                    prev is not None and (
                        prev_a.get("riskScore") != curr_a.get("riskScore")
                        or prev_a.get("verdict") != curr_a.get("verdict")
                        or {f["id"] for f in prev_a.get("findings", [])} != {f["id"] for f in curr_a.get("findings", [])}
                        or prev["sha256"] != latest["sha256"]
                    )
                )
                curr_live = _with_live(curr_a, now)
                findings = curr_live.get("findings", [])
                out.append({
                    "id": d["id"],
                    "title": d["title"],
                    "url": d["url"],
                    "source": d["source"],
                    "createdAt": d["created_at"],
                    "updatedAt": d["updated_at"],
                    "snapshotCount": len(snaps),
                    "lastCheckedAt": latest["fetched_at"],
                    "riskScore": curr_live.get("riskScore", 0),
                    "verdict": curr_live.get("verdict"),
                    "verdictLabel": curr_live.get("verdictLabel"),
                    "verdictLine": curr_live.get("verdictLine"),
                    "counts": curr_live.get("counts", {}),
                    "deadline": _deadline_summary(curr_live, now),
                    "ai": {"status": curr_live.get("ai", {}).get("status"), "label": curr_live.get("ai", {}).get("label")},
                    "topFinding": findings[0]["title"] if findings else None,
                    "changedSincePrev": changed,
                    "scoreDelta": (curr_live.get("riskScore", 0) - prev_a.get("riskScore", 0)) if (changed and prev_a) else 0,
                    "changedSinceAt": prev["fetched_at"] if changed and prev else None,
                })
        out.sort(key=lambda s: (0 if s["changedSincePrev"] else 1, -int(s["riskScore"] or 0), s["title"]))
        return out

    def _snapshot_public(self, row: sqlite3.Row, now: _dt.datetime, include_text: bool = True) -> dict:
        analysis = _with_live(json.loads(row["analysis_json"]), now)
        snap = {
            "id": row["id"], "seq": int(row["seq"]), "fetchedAt": row["fetched_at"],
            "sha256": row["sha256"], "analysis": analysis,
        }
        if include_text:
            snap["text"] = row["text"]
        return snap

    def get_document(self, doc_id: str, now: _dt.datetime | None = None) -> dict | None:
        now = now or _dt.datetime.now(_dt.timezone.utc)
        with self._lock:
            d = self._conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
            if not d:
                return None
            snaps = self._snapshots(doc_id)
            if not snaps:
                return None
            latest = snaps[-1]
            prev = snaps[-2] if len(snaps) > 1 else None
            curr = self._snapshot_public(latest, now, include_text=True)
            prev_pub = self._snapshot_public(prev, now, include_text=True) if prev else None
            if prev_pub is not None and prev is not None:
                prev_analysis_raw = json.loads(prev["analysis_json"])
                diff = diff_snapshots(
                    {"id": prev["id"], "fetchedAt": prev["fetched_at"], "text": prev["text"], "analysis": prev_analysis_raw},
                    {"id": latest["id"], "fetchedAt": latest["fetched_at"], "text": latest["text"], "analysis": json.loads(latest["analysis_json"])},
                )
            else:
                diff = {"available": False}
            reports = self.reports_for(doc_id)
        return {
            "document": {
                "id": d["id"], "title": d["title"], "url": d["url"], "source": d["source"],
                "createdAt": d["created_at"], "updatedAt": d["updated_at"],
                "snapshotCount": len(snaps),
            },
            "snapshot": curr,
            "previous": prev_pub,
            "snapshotCount": len(snaps),
            "diff": diff,
            "reports": reports,
        }

    def stats(self) -> dict:
        with self._lock:
            docs = self._conn.execute("SELECT COUNT(*) AS n FROM documents").fetchone()["n"]
            snaps = self._conn.execute("SELECT COUNT(*) AS n FROM snapshots").fetchone()["n"]
            reps = self._conn.execute("SELECT COUNT(*) AS n, COALESCE(SUM(confirm_count),0) AS c FROM reports").fetchone()
            findings = 0
            for r in self._conn.execute("SELECT analysis_json FROM snapshots").fetchall():
                findings += len(json.loads(r["analysis_json"]).get("findings", []))
        spec = engine.load_rules()
        return {
            "documents": int(docs), "snapshots": int(snaps), "findings": int(findings),
            "reports": int(reps["n"]), "confirms": int(reps["c"]),
            "rules": len(spec["rules"]), "engineVersion": spec["version"],
        }

    # ---- writes ----
    def create_document(self, title: str, text: str, url: str = "", source: str = "",
                        now: _dt.datetime | None = None) -> str | None:
        now = now or _dt.datetime.now(_dt.timezone.utc)
        title = (title or "").strip()[:140] or "Untitled document"
        text = (text or "").strip()
        if not text or len(text) > MAX_TEXT_CHARS:
            return None
        url = (url or "").strip()[:300]
        source = (source or "Pasted rules text").strip()[:60] or "Pasted rules text"
        doc_id = "doc-" + uuid.uuid4().hex[:8]
        snap_id = "snap-" + uuid.uuid4().hex[:8]
        stamp = _iso(now)
        analysis = engine.analyze(text, title=title, now_utc=now)
        with self._lock:
            self._conn.execute(
                "INSERT INTO documents (id, title, url, source, created_at, updated_at) VALUES (?,?,?,?,?,?)",
                (doc_id, title, url, source, stamp, stamp),
            )
            self._conn.execute(
                "INSERT INTO snapshots (id, document_id, seq, text, sha256, fetched_at, analysis_json) VALUES (?,?,?,?,?,?,?)",
                (snap_id, doc_id, 1, text, _sha(text), stamp, json.dumps(analysis, ensure_ascii=False)),
            )
            self._conn.commit()
        self._emit("document_created", {"documentId": doc_id})
        return doc_id

    def add_snapshot(self, doc_id: str, text: str, now: _dt.datetime | None = None) -> str | None:
        now = now or _dt.datetime.now(_dt.timezone.utc)
        text = (text or "").strip()
        if not text or len(text) > MAX_TEXT_CHARS:
            return None
        stamp = _iso(now)
        with self._lock:
            d = self._conn.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
            if not d:
                return None
            row = self._conn.execute("SELECT COALESCE(MAX(seq),0) AS m FROM snapshots WHERE document_id = ?", (doc_id,)).fetchone()
            seq = int(row["m"]) + 1
            snap_id = "snap-" + uuid.uuid4().hex[:8]
            analysis = engine.analyze(text, title=d["title"], now_utc=now)
            self._conn.execute(
                "INSERT INTO snapshots (id, document_id, seq, text, sha256, fetched_at, analysis_json) VALUES (?,?,?,?,?,?,?)",
                (snap_id, doc_id, seq, text, _sha(text), stamp, json.dumps(analysis, ensure_ascii=False)),
            )
            self._conn.execute("UPDATE documents SET updated_at = ? WHERE id = ?", (stamp, doc_id))
            self._conn.commit()
        self._emit("snapshot_added", {"documentId": doc_id, "snapshotId": snap_id})
        return snap_id

    def add_report(self, category: str, note: str, document_id: str | None = None,
                   alias: str | None = None, now: _dt.datetime | None = None) -> dict | None:
        spec = engine.load_rules()
        if category not in spec["categories"]:
            return None
        note = (note or "").strip()
        if not note or len(note) > MAX_NOTE_CHARS:
            return None
        alias = (alias or "").strip()[:MAX_ALIAS_CHARS] or "Anonymous"
        now = now or _dt.datetime.now(_dt.timezone.utc)
        rep_id = "rep-" + uuid.uuid4().hex[:8]
        with self._lock:
            if document_id:
                exists = self._conn.execute("SELECT 1 FROM documents WHERE id = ?", (document_id,)).fetchone()
                if not exists:
                    return None
            else:
                document_id = None
            self._conn.execute(
                "INSERT INTO reports (id, document_id, category, note, alias, confirm_count, created_at) VALUES (?,?,?,?,?,?,?)",
                (rep_id, document_id, category, note, alias, 0, _iso(now)),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM reports WHERE id = ?", (rep_id,)).fetchone()
            out = self._report_row(row)
        self._emit("report_added", {"reportId": rep_id, "documentId": document_id})
        return out

    def confirm_report(self, report_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()
            if not row:
                return None
            self._conn.execute("UPDATE reports SET confirm_count = confirm_count + 1 WHERE id = ?", (report_id,))
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM reports WHERE id = ?", (report_id,)).fetchone()
            out = self._report_row(row)
        self._emit("report_confirmed", {"reportId": report_id, "documentId": out["documentId"]})
        return out
