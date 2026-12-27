#!/usr/bin/env python3
"""Capture ClauseDiff preview screenshots with Playwright (Chromium).

Usage (server must already be running on BASE_URL):
    python3 tools/capture_previews.py --base-url http://127.0.0.1:8080 --out ..

Writes preview-desktop.png (1440x900) and preview-mobile.png (390x844 @2x) to
--out, plus QA extras in screenshots/.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from playwright.sync_api import sync_playwright


def wait_ready(page):
    page.wait_for_selector("#detail-main .doc-title", timeout=15000)
    page.wait_for_selector("#findings-panel .finding", timeout=15000)
    page.wait_for_function("document.body.dataset.ready === '1'", timeout=15000)
    page.wait_for_timeout(350)


def metrics(page):
    return page.evaluate(
        """() => {
            const doc = document.documentElement;
            const box = (sel) => {
                const el = document.querySelector(sel);
                if (!el) return null;
                const b = el.getBoundingClientRect();
                return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
            };
            const clipped = [];
            document.querySelectorAll('.panel, .vcard, .finding, .doc-item, .dblock, .report').forEach((el) => {
                if (el.scrollWidth > el.clientWidth + 2) {
                    clipped.push((el.className || el.tagName) + ' scrollW=' + el.scrollWidth + ' clientW=' + el.clientWidth);
                }
            });
            return {
                viewport: [window.innerWidth, window.innerHeight],
                docScrollWidth: doc.scrollWidth,
                docScrollHeight: doc.scrollHeight,
                horizontalOverflow: doc.scrollWidth > window.innerWidth + 1,
                title: document.title,
                riskNumber: (document.querySelector('.risk-number') || {}).textContent || '',
                verdict: (document.querySelector('.verdict-badge') || {}).textContent || '',
                deadlineMain: (document.querySelector('.deadline-main') || {}).textContent || '',
                findingCount: document.querySelectorAll('#findings-panel .finding').length,
                changeChips: document.querySelectorAll('#changes-panel .change-chip').length,
                diffBlocks: document.querySelectorAll('#changes-panel .dblock').length,
                reports: document.querySelectorAll('#community-panel .report').length,
                headerBox: box('.topbar'),
                docTitleBox: box('.doc-title'),
                verdictGridBox: box('.verdict-grid'),
                changesBox: box('#changes-panel'),
                clipped,
            };
        }"""
    )


def capture(base_url, out_dir, qa_dir):
    os.makedirs(qa_dir, exist_ok=True)
    report = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch()

        # ---------- desktop ----------
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1,
                                  reduced_motion="reduce", locale="en-US")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.goto(base_url + "/", wait_until="networkidle")
        wait_ready(page)
        report["desktop"] = metrics(page)
        page.screenshot(path=os.path.join(out_dir, "preview-desktop.png"))
        page.screenshot(path=os.path.join(qa_dir, "desktop-full.png"), full_page=True)

        # second document (grant)
        page.goto(base_url + "/?doc=doc-civic-grant", wait_until="networkidle")
        wait_ready(page)
        report["desktop_grant"] = metrics(page)
        page.screenshot(path=os.path.join(qa_dir, "desktop-grant.png"))
        page.screenshot(path=os.path.join(qa_dir, "desktop-grant-full.png"), full_page=True)

        # third document (Build Break terms)
        page.goto(base_url + "/?doc=doc-build-break", wait_until="networkidle")
        wait_ready(page)
        report["desktop_buildbreak"] = metrics(page)
        page.screenshot(path=os.path.join(qa_dir, "desktop-buildbreak.png"))
        page.screenshot(path=os.path.join(qa_dir, "desktop-buildbreak-full.png"), full_page=True)

        # new-document dialog with sample chips
        page.goto(base_url + "/", wait_until="networkidle")
        wait_ready(page)
        page.click("#scan-open")
        page.wait_for_selector("#scan-dialog[open]", timeout=5000)
        page.wait_for_selector("#scan-dialog [data-sample]", timeout=5000)
        page.screenshot(path=os.path.join(qa_dir, "scan-dialog.png"))
        page.click('#scan-dialog [data-sample="edited"]')
        page.wait_for_timeout(200)
        report["scan_dialog_filled"] = page.evaluate("() => ({title: document.querySelector('#scan-title').value, chars: document.querySelector('#scan-text').value.length})")
        page.screenshot(path=os.path.join(qa_dir, "scan-dialog-filled.png"))
        page.click("#scan-cancel")

        # re-check dialog
        page.click('[data-action="recheck-open"]')
        page.wait_for_selector("#recheck-dialog[open]", timeout=5000)
        page.screenshot(path=os.path.join(qa_dir, "recheck-dialog.png"))
        page.click("#recheck-cancel")

        # severity filter (high only)
        page.click('#findings-panel [data-sev="high"]')
        page.wait_for_timeout(150)
        report["filtered_high"] = page.evaluate("() => document.querySelectorAll('#findings-panel .finding').length")
        page.locator("#findings-panel").scroll_into_view_if_needed()
        page.screenshot(path=os.path.join(qa_dir, "findings-filter-high.png"))
        page.click('#findings-panel [data-sev="all"]')

        # community panel
        page.locator("#community-panel").scroll_into_view_if_needed()
        page.wait_for_timeout(150)
        page.screenshot(path=os.path.join(qa_dir, "community-panel.png"))

        report["desktop_console_errors"] = errors
        ctx.close()

        # ---------- mobile ----------
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                   is_mobile=True, has_touch=True, reduced_motion="reduce", locale="en-US")
        mpage = mctx.new_page()
        merrors = []
        mpage.on("pageerror", lambda e: merrors.append(str(e)))
        mpage.on("console", lambda m: merrors.append(m.text) if m.type == "error" else None)
        mpage.goto(base_url + "/", wait_until="networkidle")
        wait_ready(mpage)
        report["mobile"] = metrics(mpage)
        mpage.screenshot(path=os.path.join(out_dir, "preview-mobile.png"))
        mpage.screenshot(path=os.path.join(qa_dir, "mobile-full.png"), full_page=True)

        mpage.goto(base_url + "/?doc=doc-civic-grant", wait_until="networkidle")
        wait_ready(mpage)
        report["mobile_grant"] = metrics(mpage)
        mpage.screenshot(path=os.path.join(qa_dir, "mobile-grant.png"))
        mpage.screenshot(path=os.path.join(qa_dir, "mobile-grant-full.png"), full_page=True)

        # mobile dialog
        mpage.click("#scan-open")
        mpage.wait_for_selector("#scan-dialog[open]", timeout=5000)
        mpage.wait_for_timeout(200)
        mpage.screenshot(path=os.path.join(qa_dir, "mobile-scan-dialog.png"))
        report["mobile_console_errors"] = merrors
        mctx.close()

        browser.close()
    return report


def main():
    here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:8080")
    parser.add_argument("--out", default=here, help="folder for preview-desktop.png / preview-mobile.png")
    args = parser.parse_args()
    qa_dir = os.path.join(args.out, "screenshots")
    report = capture(args.base_url, args.out, qa_dir)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    problems = []
    for key in ("desktop", "mobile", "desktop_grant", "desktop_buildbreak", "mobile_grant"):
        if report[key]["horizontalOverflow"]:
            problems.append(f"{key}: horizontal overflow")
        if report[key]["clipped"]:
            problems.append(f"{key}: clipped elements {report[key]['clipped']}")
    if report.get("desktop_console_errors") or report.get("mobile_console_errors"):
        problems.append("console/page errors present")
    if problems:
        print("PROBLEMS: " + "; ".join(problems), file=sys.stderr)
        sys.exit(1)
    print("CAPTURE OK")


if __name__ == "__main__":
    main()
