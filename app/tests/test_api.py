"""Flask API + realtime (SSE) integration tests for ClauseDiff.

Run from app/:  python3 -m unittest discover -s tests -v
"""
from __future__ import annotations

import http.client
import json
import logging
import os
import socket
import sys
import threading
import time
import unittest

os.environ["CLAUSEDIFF_STORE"] = "memory"
logging.getLogger("werkzeug").setLevel(logging.ERROR)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import app as app_module  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.app = app_module.create_app(":memory:")
        self.client = self.app.test_client()

    def post(self, url, payload):
        return self.client.post(url, data=json.dumps(payload), content_type="application/json")

    # ---------- pages and headers ----------
    def test_index_page(self):
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        html = res.get_data(as_text=True)
        self.assertIn("ClauseDiff", html)
        self.assertIn('/static/app.js', html)
        self.assertIn('/static/style.css', html)
        self.assertNotIn("<script>", html)  # no inline script: CSP script-src 'self'
        self.assertIn("default-src 'self'", res.headers.get("Content-Security-Policy", ""))
        self.assertEqual(res.headers.get("X-Content-Type-Options"), "nosniff")

    def test_static_assets_served(self):
        for path in ("/static/app.js", "/static/style.css"):
            res = self.client.get(path)
            self.assertEqual(res.status_code, 200, path)
            self.assertGreater(len(res.get_data()), 1000)

    def test_health(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["service"], "clausediff")
        self.assertEqual(body["store"], "memory")

    # ---------- state ----------
    def test_state_shape(self):
        res = self.client.get("/api/state")
        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertEqual(len(body["documents"]), 3)
        self.assertEqual(len(body["reports"]), 3)
        self.assertEqual(body["stats"]["documents"], 3)
        self.assertEqual(body["stats"]["rules"], 18)
        self.assertEqual(body["engine"]["llm"], "none")
        self.assertIn("ai", body["categories"])
        self.assertIn("critical", body["severities"])
        self.assertEqual(body["documents"][0]["id"], "doc-northern-lights")
        self.assertTrue(body["documents"][0]["changedSincePrev"])

    def test_document_detail(self):
        res = self.client.get("/api/documents/doc-northern-lights")
        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertEqual(body["snapshotCount"], 2)
        self.assertTrue(body["diff"]["available"])
        self.assertEqual(body["diff"]["scoreDelta"], 66)
        self.assertEqual(body["snapshot"]["analysis"]["riskScore"], 100)
        self.assertEqual(len(body["reports"]), 2)
        self.assertIn("draft", body["snapshot"]["analysis"])
        self.assertNotIn("analysis_json", body["snapshot"])

    def test_document_not_found_returns_json(self):
        res = self.client.get("/api/documents/does-not-exist")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.get_json()["error"], "Document not found")

    def test_unknown_api_route_returns_json_404(self):
        res = self.client.get("/api/nope")
        self.assertEqual(res.status_code, 404)
        self.assertIn("error", res.get_json())

    def test_method_not_allowed(self):
        res = self.client.get("/api/reports")
        self.assertEqual(res.status_code, 405)
        self.assertIn("error", res.get_json())

    # ---------- create document ----------
    def test_create_document(self):
        res = self.post("/api/documents", {
            "title": "Spring Photo Prize 2027",
            "url": "https://example.org/photo",
            "text": "An entry fee of $15 applies. AI images are prohibited. Deadline: 2027-05-01 12:00 UTC.",
        })
        self.assertEqual(res.status_code, 201)
        body = res.get_json()
        doc_id = body["document"]["id"]
        self.assertEqual(body["document"]["title"], "Spring Photo Prize 2027")
        self.assertEqual(body["snapshotCount"], 1)
        self.assertFalse(body["diff"]["available"])
        ids = [f["id"] for f in body["snapshot"]["analysis"]["findings"]]
        self.assertIn("fee_required", ids)
        self.assertIn("ai_banned", ids)
        self.assertEqual(body["snapshot"]["analysis"]["deadline"]["primary"]["kst"], "1 May 2027, 21:00 KST")

        state = self.client.get("/api/state").get_json()
        self.assertEqual(len(state["documents"]), 4)
        self.assertTrue(any(d["id"] == doc_id for d in state["documents"]))

    def test_create_document_requires_text(self):
        res = self.post("/api/documents", {"title": "Empty", "text": "   "})
        self.assertEqual(res.status_code, 400)
        self.assertIn("Paste the rules text", res.get_json()["error"])

    def test_create_document_rejects_too_long(self):
        res = self.post("/api/documents", {"title": "Long", "text": "a" * 60001})
        self.assertEqual(res.status_code, 400)

    def test_create_document_bad_json(self):
        res = self.client.post("/api/documents", data="not json", content_type="application/json")
        self.assertEqual(res.status_code, 400)

    def test_request_too_large(self):
        res = self.client.post("/api/documents", data=b"x" * (300 * 1024), content_type="application/json")
        self.assertEqual(res.status_code, 413)
        self.assertIn("error", res.get_json())

    # ---------- snapshots ----------
    def test_add_snapshot_and_diff(self):
        res = self.post("/api/documents/doc-civic-grant/snapshots", {
            "text": "Entry is free. Proposals must be submitted by 2027-02-28 23:59 CET. AI tools are welcome and must be disclosed.",
        })
        self.assertEqual(res.status_code, 201)
        body = res.get_json()
        self.assertEqual(body["snapshotCount"], 2)
        self.assertTrue(body["diff"]["available"])
        labels = [c["label"] for c in body["diff"]["changes"]]
        self.assertTrue(any("No longer flagged" in x for x in labels))

    def test_add_snapshot_validation(self):
        res = self.post("/api/documents/doc-civic-grant/snapshots", {"text": ""})
        self.assertEqual(res.status_code, 400)
        res = self.post("/api/documents/nope/snapshots", {"text": "Hello"})
        self.assertEqual(res.status_code, 404)

    # ---------- reports ----------
    def test_add_and_confirm_report(self):
        res = self.post("/api/reports", {
            "documentId": "doc-northern-lights", "category": "deadline",
            "note": "Two different deadlines in the same PDF.", "alias": "tester",
        })
        self.assertEqual(res.status_code, 201)
        rep = res.get_json()["report"]
        self.assertEqual(rep["confirmCount"], 0)
        self.assertEqual(rep["documentTitle"], "Northern Lights Short Film Festival 2027")
        up = self.client.post("/api/reports/" + rep["id"] + "/confirm")
        self.assertEqual(up.status_code, 200)
        self.assertEqual(up.get_json()["report"]["confirmCount"], 1)
        state = self.client.get("/api/state").get_json()
        self.assertEqual(state["stats"]["reports"], 4)
        self.assertEqual(state["reports"][0]["id"], rep["id"])

    def test_report_validation(self):
        self.assertEqual(self.post("/api/reports", {"category": "ai", "note": ""}).status_code, 400)
        self.assertEqual(self.post("/api/reports", {"category": "bogus", "note": "x"}).status_code, 400)
        self.assertEqual(self.post("/api/reports", {"category": "ai", "note": "x" * 281}).status_code, 400)
        self.assertEqual(self.post("/api/reports", {"category": "ai", "note": "ok", "documentId": "missing"}).status_code, 400)
        self.assertEqual(self.client.post("/api/reports/nope/confirm").status_code, 404)

    # ---------- reset ----------
    def test_reset(self):
        self.post("/api/documents", {"title": "Temp", "text": "Entry fee is $10."})
        self.post("/api/reports", {"category": "fee", "note": "temp note"})
        res = self.client.post("/api/reset")
        self.assertEqual(res.status_code, 200)
        state = self.client.get("/api/state").get_json()
        self.assertEqual(len(state["documents"]), 3)
        self.assertEqual(len(state["reports"]), 3)

    # ---------- samples endpoint ----------
    def test_samples(self):
        res = self.client.get("/api/samples")
        self.assertEqual(res.status_code, 200)
        keys = [s["key"] for s in res.get_json()["samples"]]
        self.assertEqual(keys, ["festival", "edited", "grant"])
        for s in res.get_json()["samples"]:
            self.assertGreater(len(s["text"]), 500)
            self.assertTrue(s["title"])

    # ---------- store isolation between apps ----------
    def test_second_app_has_separate_state(self):
        self.post("/api/reports", {"category": "fee", "note": "only in first app"})
        other = app_module.create_app(":memory:")
        state = other.test_client().get("/api/state").get_json()
        self.assertEqual(state["stats"]["reports"], 3)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class RealtimeTests(unittest.TestCase):
    """Runs the real threaded server and listens to /api/stream like the browser does."""

    @classmethod
    def setUpClass(cls):
        cls.app = app_module.create_app(":memory:")
        cls.server = make_server("127.0.0.1", 0, cls.app, threaded=True)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join(timeout=5)

    def open_stream(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=8)
        conn.request("GET", "/api/stream")
        resp = conn.getresponse()
        self.assertEqual(resp.status, 200)
        self.assertIn("text/event-stream", resp.getheader("Content-Type", ""))
        return conn, resp

    def read_until(self, resp, needle: str, limit: int = 40) -> str:
        seen = []
        for _ in range(limit):
            line = resp.fp.readline()
            if not line:
                break
            text = line.decode("utf-8", "replace")
            seen.append(text)
            if needle in text:
                return "".join(seen)
        self.fail(f"did not see {needle!r} in SSE output: {''.join(seen)!r}")

    def http_json(self, method, path, payload=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=8)
        headers = {"Content-Type": "application/json"} if payload is not None else {}
        conn.request(method, path, json.dumps(payload) if payload is not None else None, headers)
        resp = conn.getresponse()
        body = resp.read().decode("utf-8")
        conn.close()
        return resp.status, body

    def test_sse_pushes_report_and_document_events(self):
        conn, resp = self.open_stream()
        try:
            hello = self.read_until(resp, "event: hello")
            self.assertIn("event: hello", hello)
            # a mutation from another client (like a second browser tab)
            status, body = self.http_json("POST", "/api/reports", {"category": "deadline", "note": "realtime check"})
            self.assertEqual(status, 201)
            rep_id = json.loads(body)["report"]["id"]
            ev = self.read_until(resp, "event: change")
            self.assertIn("event: change", ev)
            # drain until the report_added payload arrives
            payload = ev
            while "report_added" not in payload:
                payload += self.read_until(resp, "data: ")
            self.assertIn("report_added", payload)

            # confirm pushes another event
            status, _ = self.http_json("POST", f"/api/reports/{rep_id}/confirm")
            self.assertEqual(status, 200)
            ev2 = self.read_until(resp, "event: change")
            self.assertIn("event: change", ev2)

            # new document pushes document_created
            status, body = self.http_json("POST", "/api/documents", {"title": "Realtime doc", "text": "Entry fee is $9."})
            self.assertEqual(status, 201)
            ev3 = self.read_until(resp, "document_created")
            self.assertIn("document_created", ev3)
        finally:
            conn.close()

    def test_sse_unsubscribes_on_disconnect(self):
        conn, resp = self.open_stream()
        self.read_until(resp, "event: hello")
        conn.close()
        time.sleep(0.3)
        # a later mutation must still reach a fresh subscriber
        conn2, resp2 = self.open_stream()
        try:
            self.read_until(resp2, "event: hello")
            self.http_json("POST", "/api/reports", {"category": "fee", "note": "after reconnect"})
            ev = self.read_until(resp2, "event: change")
            self.assertIn("event: change", ev)
        finally:
            conn2.close()

    def test_live_state_reflects_new_events(self):
        self.http_json("POST", "/api/documents", {"title": "Live check", "text": "Open to filmmakers everywhere. Prizes: cash. Deadline: 2027-06-01."})
        status, body = self.http_json("GET", "/api/state")
        self.assertEqual(status, 200)
        titles = [d["title"] for d in json.loads(body)["documents"]]
        self.assertIn("Live check", titles)


if __name__ == "__main__":
    unittest.main()
