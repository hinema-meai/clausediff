"""ClauseDiff local server — Flask + SQLite + Server-Sent Events.

Zero keys, zero network. The same rulebook and UI ship in the Convex
deployment (convex/ + src/); this Flask app is the local reference demo.

Run:
    python3 app.py            # http://127.0.0.1:8080
    CLAUSEDIFF_STORE=memory python3 app.py
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import queue
import threading

from flask import Flask, Response, jsonify, render_template, request

from clausediff import engine, seeding
from clausediff.store import Store

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(HERE, "data", "clausediff.sqlite3")


def _now() -> _dt.datetime:
    return _dt.datetime.now(_dt.timezone.utc)


def _iso_now() -> str:
    return _now().strftime("%Y-%m-%dT%H:%M:%SZ")


def create_app(db_path: str | None = None, auto_seed: bool = True) -> Flask:
    app = Flask(__name__, template_folder="templates", static_folder="static")
    app.config["MAX_CONTENT_LENGTH"] = 256 * 1024
    app.json.ensure_ascii = False

    if db_path is None:
        db_path = ":memory:" if os.environ.get("CLAUSEDIFF_STORE") == "memory" else os.environ.get("CLAUSEDIFF_DB", DEFAULT_DB)
    store = Store(db_path, auto_seed=auto_seed)
    app.config["STORE"] = store

    subscribers: set[queue.Queue] = set()
    sub_lock = threading.Lock()

    def _broker(event_type: str, payload: dict) -> None:
        msg = {"type": event_type, **payload}
        with sub_lock:
            targets = list(subscribers)
        for q in targets:
            try:
                q.put_nowait(msg)
            except Exception:
                pass

    store.add_listener(_broker)

    @app.after_request
    def _headers(resp: Response) -> Response:
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        if not request.path.endswith("/api/stream"):
            resp.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; img-src 'self' data:; connect-src 'self'; "
                "style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'self'",
            )
        return resp

    def _json_body() -> dict:
        data = request.get_json(silent=True)
        return data if isinstance(data, dict) else {}

    def _err(code: int, message: str):
        return jsonify({"error": message}), code

    # ---------------- pages ----------------
    @app.get("/")
    def index():
        return render_template("index.html", engine_version=engine.ENGINE_VERSION)

    @app.get("/health")
    def health():
        return jsonify({
            "status": "ok", "service": "clausediff", "version": engine.ENGINE_VERSION,
            "mode": "local", "store": "memory" if store.memory else "sqlite",
            "time": _iso_now(),
        })

    # ---------------- API ----------------
    @app.get("/api/state")
    def api_state():
        now = _now()
        spec = engine.load_rules()
        return jsonify({
            "documents": store.list_documents(now),
            "reports": store.list_reports(40),
            "stats": store.stats(),
            "engine": {
                "version": spec["version"], "name": spec["name"],
                "rules": len(spec["rules"]), "llm": "none",
            },
            "categories": spec["categories"],
            "severities": spec["severities"],
            "serverTime": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        })

    @app.get("/api/samples")
    def api_samples():
        return jsonify({"samples": [
            {"key": "festival", "title": "Northern Lights Short Film Festival 2027", "url": "https://example.org/northern-lights/rules",
             "text": seeding.read_sample("northern-lights-2027-a.md")},
            {"key": "edited", "title": "Northern Lights Short Film Festival 2027 (updated)", "url": "https://example.org/northern-lights/rules",
             "text": seeding.read_sample("northern-lights-2027-b.md")},
            {"key": "grant", "title": "Civic Tech Impact Grant 2027", "url": "https://example.org/civic-tech-grant/call",
             "text": seeding.read_sample("civic-tech-grant-2027.md")},
        ]})

    @app.get("/api/documents/<doc_id>")
    def api_document(doc_id: str):
        detail = store.get_document(doc_id, _now())
        if detail is None:
            return _err(404, "Document not found")
        return jsonify(detail)

    @app.post("/api/documents")
    def api_create_document():
        body = _json_body()
        title = str(body.get("title") or "").strip()
        text = str(body.get("text") or "").strip()
        if not text:
            return _err(400, "Paste the rules text to analyze (field: text)")
        if len(text) > 60000:
            return _err(400, "Text is too long (60,000 characters max)")
        doc_id = store.create_document(
            title=title, text=text,
            url=str(body.get("url") or ""), source=str(body.get("source") or "Pasted rules text"),
            now=_now(),
        )
        if doc_id is None:
            return _err(400, "Could not save the document")
        return jsonify(store.get_document(doc_id, _now())), 201

    @app.post("/api/documents/<doc_id>/snapshots")
    def api_add_snapshot(doc_id: str):
        body = _json_body()
        text = str(body.get("text") or "").strip()
        if not text:
            return _err(400, "Paste the latest rules text to compare (field: text)")
        snap_id = store.add_snapshot(doc_id, text, _now())
        if snap_id is None:
            return _err(404, "Document not found")
        return jsonify(store.get_document(doc_id, _now())), 201

    @app.post("/api/reports")
    def api_add_report():
        body = _json_body()
        category = str(body.get("category") or "").strip()
        note = str(body.get("note") or "").strip()
        document_id = body.get("documentId") or None
        alias = body.get("alias")
        if not note:
            return _err(400, "Write a short note about the trap (field: note)")
        if len(note) > 280:
            return _err(400, "Keep the note to 280 characters or less")
        report = store.add_report(
            category=category, note=note,
            document_id=str(document_id) if document_id else None,
            alias=str(alias) if alias else None, now=_now(),
        )
        if report is None:
            return _err(400, "Unknown category or document")
        return jsonify({"report": report}), 201

    @app.post("/api/reports/<report_id>/confirm")
    def api_confirm_report(report_id: str):
        report = store.confirm_report(report_id)
        if report is None:
            return _err(404, "Report not found")
        return jsonify({"report": report})

    @app.post("/api/reset")
    def api_reset():
        store.reset(_now())
        return jsonify({"ok": True, "serverTime": _iso_now()})

    # ---------------- realtime (SSE) ----------------
    @app.get("/api/stream")
    def api_stream():
        q: queue.Queue = queue.Queue(maxsize=32)
        with sub_lock:
            subscribers.add(q)

        def gen():
            try:
                yield "retry: 2000\n\n"
                yield "event: hello\ndata: {\"ok\":true}\n\n"
                while True:
                    try:
                        msg = q.get(timeout=15)
                    except queue.Empty:
                        yield ": ping\n\n"
                        continue
                    yield f"event: change\ndata: {json.dumps(msg, ensure_ascii=False)}\n\n"
            finally:
                with sub_lock:
                    subscribers.discard(q)

        return Response(gen(), mimetype="text/event-stream", headers={
            "Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive",
        })

    @app.errorhandler(404)
    def _404(_e):
        if request.path.startswith("/api/"):
            return _err(404, "Not found")
        return "Not found", 404

    @app.errorhandler(405)
    def _405(_e):
        return _err(405, "Method not allowed")

    @app.errorhandler(413)
    def _413(_e):
        return _err(413, "Request body too large")

    return app


app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    host = os.environ.get("HOST", "127.0.0.1")
    app.run(host=host, port=port, debug=False, threaded=True)
