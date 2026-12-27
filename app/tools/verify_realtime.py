#!/usr/bin/env python3
"""End-to-end browser check: two tabs + realtime reports + scan + re-check diff.

Usage (server running on BASE_URL):
    python3 tools/verify_realtime.py --base-url http://127.0.0.1:8080 --out ..
Writes screenshots to <out>/screenshots/ and prints a JSON report.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request

from playwright.sync_api import sync_playwright


def api(base_url: str, path: str):
    with urllib.request.urlopen(base_url + path, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def main():
    here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="http://127.0.0.1:8080")
    ap.add_argument("--out", default=here)
    args = ap.parse_args()
    base = args.base_url.rstrip("/")
    qa = os.path.join(args.out, "screenshots")
    os.makedirs(qa, exist_ok=True)

    # clean slate so the report is reproducible
    req = urllib.request.Request(base + "/api/reset", method="POST")
    urllib.request.urlopen(req, timeout=10).read()

    samples = {s["key"]: s for s in api(base, "/api/samples")["samples"]}
    report: dict = {"ok": False, "steps": [], "console_errors": []}

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce", locale="en-US")

        page_a = ctx.new_page()
        page_a.on("pageerror", lambda e: report["console_errors"].append("A pageerror: " + str(e)))
        page_a.on("console", lambda m: report["console_errors"].append("A console: " + m.text) if m.type == "error" else None)
        page_a.goto(base + "/", wait_until="networkidle")
        page_a.wait_for_selector("#community-panel .report", timeout=10000)
        page_a.wait_for_function("document.querySelector('#conn-text').textContent.indexOf('live') !== -1", timeout=8000)
        report["conn_text_a"] = page_a.inner_text("#conn-text")
        initial_confirms = page_a.evaluate("() => document.querySelector('#community-panel .report .confirm-count').textContent")
        report["steps"].append(f"tab A connected: {report['conn_text_a']!r}, reports={page_a.locator('#community-panel .report').count()}")

        page_b = ctx.new_page()
        page_b.goto(base + "/", wait_until="networkidle")
        page_b.wait_for_selector("#report-form", timeout=10000)
        page_b.wait_for_function("document.querySelector('#conn-text').textContent.indexOf('live') !== -1", timeout=8000)

        note = "Gate-check: the fee is buried in FAQ footnote 3."
        page_b.select_option("#report-cat", "fee")
        page_b.fill("#report-note", note)
        page_b.fill("#report-alias", "e2e-tester")
        page_b.click("#report-submit")
        page_b.wait_for_selector(f"#community-panel .report-note:text-is('{note}')", timeout=8000)
        report["steps"].append("tab B posted a fee report")

        # tab A must receive it over SSE without reloading
        page_a.wait_for_selector(f"#community-panel .report-note:text-is('{note}')", timeout=8000)
        report["realtime_report_on_a"] = True
        report["steps"].append("tab A showed the new report live (no reload)")
        top_stats_a = page_a.inner_text("#top-stats")
        report["top_stats_a"] = top_stats_a
        page_a.locator("#community-panel").scroll_into_view_if_needed()
        page_a.wait_for_timeout(200)
        page_a.screenshot(path=os.path.join(qa, "realtime-report-a.png"))

        # confirm on B -> count changes on A live
        card_b = page_b.locator("#community-panel .report", has_text=note)
        card_b.locator(".confirm-btn").click()
        card_a = page_a.locator("#community-panel .report", has_text=note)
        page_a.wait_for_function(
            "(note) => { const cards=[...document.querySelectorAll('#community-panel .report')]; const c=cards.find(x=>x.textContent.includes(note)); return c && c.querySelector('.confirm-count').textContent === '1'; }",
            arg=note, timeout=8000,
        )
        report["realtime_confirm_on_a"] = True
        report["steps"].append("tab A saw the confirmation count go 0 -> 1 live")

        # scan a new document from tab A using a sample chip
        page_a.locator("#scan-open").scroll_into_view_if_needed()
        page_a.click("#scan-open")
        page_a.wait_for_selector("#scan-dialog[open]", timeout=5000)
        page_a.click('#scan-dialog [data-sample="festival"]')
        page_a.wait_for_timeout(150)
        page_a.click("#scan-submit")
        page_a.wait_for_selector("#detail-main .doc-title", timeout=10000)
        page_a.wait_for_function("document.querySelector('#detail-main .doc-title').textContent.includes('Northern Lights')", timeout=8000)
        page_a.wait_for_timeout(400)
        scan_score = page_a.inner_text(".risk-number")
        scan_findings = page_a.locator("#findings-panel .finding").count()
        report["scan_score"] = scan_score
        report["scan_findings"] = scan_findings
        report["steps"].append(f"scanned sample festival rules: score={scan_score}, findings={scan_findings}")
        page_a.screenshot(path=os.path.join(qa, "scan-result.png"))

        # re-check the same document with the quietly edited sample text
        page_a.click('[data-action="recheck-open"]')
        page_a.wait_for_selector("#recheck-dialog[open]", timeout=5000)
        page_a.fill("#recheck-text", samples["edited"]["text"])
        page_a.click("#recheck-submit")
        page_a.wait_for_selector("#changes-panel .change-chip", timeout=10000)
        page_a.wait_for_selector("#changes-panel .dblock", timeout=10000)
        page_a.wait_for_timeout(400)
        after_score = page_a.inner_text(".risk-number")
        chips = page_a.locator("#changes-panel .change-chip").all_inner_texts()
        blocks = page_a.locator("#changes-panel .dblock").count()
        report["recheck_score"] = after_score
        report["recheck_chips"] = chips
        report["recheck_blocks"] = blocks
        report["steps"].append(f"re-check diff appeared: score={after_score}, chips={len(chips)}, blocks={blocks}")
        page_a.locator("#changes-panel").scroll_into_view_if_needed()
        page_a.wait_for_timeout(200)
        page_a.screenshot(path=os.path.join(qa, "recheck-diff.png"))

        # doc list on tab B also reflects the new document
        page_b.wait_for_function("() => document.querySelectorAll('#doc-list .doc-item').length === 4", timeout=8000)
        report["realtime_doclist_on_b"] = page_b.locator("#doc-list .doc-item").count()
        report["steps"].append("tab B document list grew to 4 live")

        ctx.close()
        browser.close()

    # reset back to the clean seed so screenshots stay reproducible
    req = urllib.request.Request(base + "/api/reset", method="POST")
    urllib.request.urlopen(req, timeout=10).read()

    ok = (
        report.get("realtime_report_on_a")
        and report.get("realtime_confirm_on_a")
        and report.get("scan_score") == "34"
        and report.get("recheck_score") == "100"
        and any("Deadline changed" in c for c in report.get("recheck_chips", []))
        and not report["console_errors"]
    )
    report["ok"] = bool(ok)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
