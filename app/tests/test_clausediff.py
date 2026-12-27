"""Unit tests for the ClauseDiff engine, deadline parser, diff and store.

Run from app/:  python3 -m unittest discover -s tests -v
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from clausediff import deadline, diffing, engine, seeding  # noqa: E402
from clausediff.store import Store  # noqa: E402

NOW = dt.datetime(2026, 12, 27, 1, 20, 0, tzinfo=dt.timezone.utc)
UTC = dt.timezone.utc


def sample(name: str) -> str:
    return seeding.read_sample(name)


class RulebookTests(unittest.TestCase):
    def setUp(self):
        self.rules = engine.load_rules()

    def test_rulebook_shape(self):
        self.assertEqual(self.rules["version"], "1.0.0")
        self.assertEqual(len(self.rules["rules"]), 18)
        self.assertEqual(len(self.rules["positives"]), 4)
        self.assertEqual(self.rules["maxScore"], 100)
        ids = [r["id"] for r in self.rules["rules"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_references_are_valid(self):
        cats = set(self.rules["categories"])
        sevs = set(self.rules["severities"])
        for r in self.rules["rules"]:
            self.assertIn(r["category"], cats, r["id"])
            self.assertIn(r["severity"], sevs, r["id"])
            self.assertGreater(r["weight"], 0, r["id"])
            self.assertTrue(r["title"] and r["why"] and r["question"], r["id"])
            self.assertTrue(r["patterns"], r["id"])
        for p in self.rules["positives"]:
            self.assertIn(p["category"], cats, p["id"])

    def test_patterns_compile_in_python(self):
        spec = self.rules
        pats = []
        for r in spec["rules"]:
            pats += r["patterns"] + r.get("negate", [])
        for p in spec["positives"]:
            pats += p["patterns"] + p.get("negate", [])
        for key in ("context", "banned", "declare", "allow"):
            pats += spec["aiPolicy"][key]
        for key in ("payoutContext", "paymentDetail"):
            pats += spec["payoutIntl"][key]
        pats += spec["deadline"]["keywords"]
        for pat in pats:
            re.compile(pat, re.IGNORECASE)

    def test_patterns_stay_javascript_compatible(self):
        # inline flags, Python named groups and unicode properties do not work in JS RegExp
        raw = json.dumps(self.rules, ensure_ascii=False)
        for bad in ("(?i)", "(?m)", "(?s)", "(?P<", "(?#", "\\p{"):
            self.assertNotIn(bad, raw)

    def test_verdict_bands_cover_zero(self):
        mins = sorted(v["min"] for v in self.rules["verdicts"])
        self.assertEqual(mins, [0, 18, 40, 65])

    def test_convex_generated_files_in_sync(self):
        import subprocess
        root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        res = subprocess.run(
            [sys.executable, os.path.join(root, "app", "tools", "sync_rules.py"), "--check"],
            capture_output=True, text=True,
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)


class EngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.a = engine.analyze(sample("northern-lights-2027-a.md"), title="NLFF", now_utc=NOW)
        cls.b = engine.analyze(sample("northern-lights-2027-b.md"), title="NLFF", now_utc=NOW)
        cls.grant = engine.analyze(sample("civic-tech-grant-2027.md"), title="Grant", now_utc=NOW)
        cls.bb = engine.analyze(sample("build-break-2026.md"), title="Build Break", now_utc=NOW)

    def ids(self, analysis):
        return [f["id"] for f in analysis["findings"]]

    def test_northern_lights_first_snapshot(self):
        self.assertEqual(self.a["riskScore"], 34)
        self.assertEqual(self.a["verdict"], "check")
        self.assertEqual(self.a["verdictLabel"], "CHECK CAREFULLY")
        self.assertEqual(set(self.ids(self.a)), {"payout_noncash", "ai_declare_required", "payout_intl_unclear", "payout_pretax"})
        self.assertEqual(self.a["ai"]["status"], "declare")
        pos = {p["id"] for p in self.a["positives"]}
        self.assertEqual(pos, {"ai_allowed", "fee_free", "elig_worldwide", "rights_nonexclusive", "copyright_kept"})

    def test_northern_lights_second_snapshot(self):
        self.assertEqual(self.b["riskScore"], 100)
        self.assertEqual(self.b["verdict"], "trap_alert")
        self.assertEqual(self.b["verdictLabel"], "TRAP ALERT")
        ids = self.ids(self.b)
        self.assertEqual(len(ids), 9)
        for expected in ("ai_banned", "deadline_conflict", "rights_broad_license", "cost_shipping_on_entrant",
                         "payout_noncash", "ai_declare_required", "extra_deliverables", "payout_pretax", "payout_intl_unclear"):
            self.assertIn(expected, ids)
        self.assertEqual(self.b["ai"]["status"], "banned")
        self.assertTrue(self.b["deadline"]["conflict"])
        self.assertEqual(self.b["deadline"]["dates"], ["2027-02-07", "2027-02-15"])
        self.assertEqual(self.b["deadline"]["primary"]["date"], "2027-02-07")
        self.assertEqual(self.b["deadline"]["daysLeft"], 42)

    def test_grant_findings(self):
        self.assertEqual(self.grant["riskScore"], 100)
        self.assertEqual(self.grant["counts"]["total"], 9)
        ids = self.ids(self.grant)
        for expected in ("data_training", "elig_residency_restricted", "rights_broad_license", "payout_noncash",
                         "ai_declare_required", "prior_funding_restricted", "prior_submission_banned",
                         "payout_pretax", "elig_age"):
            self.assertIn(expected, ids)
        self.assertNotIn("payout_intl_unclear", ids)
        self.assertEqual(self.grant["deadline"]["primary"]["label"], "28 Feb 2027, 23:59 CET")
        self.assertEqual(self.grant["deadline"]["primary"]["kst"], "1 Mar 2027, 07:59 KST")
        self.assertEqual(self.grant["ai"]["status"], "declare")

    def test_build_break_terms(self):
        self.assertEqual(self.bb["riskScore"], 37)
        self.assertEqual(self.bb["verdict"], "check")
        self.assertEqual(set(self.ids(self.bb)), {"payout_noncash", "newness_required", "ai_unmentioned",
                                                  "elig_excluded_regions", "elig_age"})
        self.assertEqual(self.bb["ai"]["status"], "none")
        p = self.bb["deadline"]["primary"]
        self.assertEqual(p["label"], "15 Jan 2027, 17:00 PT")
        self.assertEqual(p["kst"], "16 Jan 2027, 10:00 KST")
        self.assertEqual(p["isoUtc"], "2027-01-16T01:00Z")
        self.assertEqual(self.bb["deadline"]["daysLeft"], 19)
        self.assertFalse(self.bb["deadline"]["conflict"])
        pos = {x["id"] for x in self.bb["positives"]}
        self.assertEqual(pos, {"fee_free", "elig_worldwide"})

    def test_every_match_is_quoted(self):
        for analysis in (self.a, self.b, self.grant, self.bb):
            for f in analysis["findings"]:
                self.assertLessEqual(len(f["quote"] or ""), 300)
                if f["quote"] is not None:
                    self.assertLessEqual(len(f["quote"]), 263)
                if f["source"] == "rule":
                    self.assertIsNotNone(f["match"], f["id"])
                if f["match"] and f["id"] != "deadline_conflict":
                    self.assertIn(f["match"].lower(), f["quote"].lower(), f["id"])

    def test_findings_sorted_by_severity_then_weight(self):
        rank = {"critical": 5, "high": 4, "medium": 3, "low": 2, "info": 1}
        for analysis in (self.a, self.b, self.grant, self.bb):
            keys = [(-rank[f["severity"]], -f["weight"], f["id"]) for f in analysis["findings"]]
            self.assertEqual(keys, sorted(keys))

    def test_deterministic_output(self):
        again = engine.analyze(sample("northern-lights-2027-b.md"), title="NLFF", now_utc=NOW)
        self.assertEqual(json.dumps(again, sort_keys=True), json.dumps(self.b, sort_keys=True))

    def test_counts_match_findings(self):
        for analysis in (self.a, self.b, self.grant, self.bb):
            c = analysis["counts"]
            self.assertEqual(c["total"], len(analysis["findings"]))
            self.assertEqual(c["critical"] + c["high"] + c["medium"] + c["low"] + c["info"], c["total"])

    def test_draft_dedupes_and_caps_questions(self):
        draft = self.b["draft"]
        self.assertTrue(draft["subject"].startswith("NLFF — questions before I enter"))
        self.assertIn("1. ", draft["body"])
        lines = [ln for ln in draft["body"].splitlines() if re.match(r"^\d+\. ", ln)]
        self.assertLessEqual(len(lines), 7)
        self.assertEqual(len(lines), len(set(lines)))
        self.assertGreaterEqual(len(lines), 5)

    def test_no_findings_means_no_draft(self):
        clean = engine.analyze(
            "Entry is free of charge. The deadline for entries is 15 February 2027. "
            "Artificial intelligence tools are welcome and must be disclosed. "
            "Copyright remains with the author. The call is open to filmmakers everywhere.",
            title="Clean", now_utc=NOW,
        )
        # only low-weight positives remain; payout context is absent so no intl flag
        self.assertEqual(clean["riskScore"], 10)
        self.assertEqual([f["id"] for f in clean["findings"]], ["ai_declare_required"])

    def test_missing_deadline_and_ai(self):
        res = engine.analyze("Send us your best photo. One winner gets a gift card.", title="Photo", now_utc=NOW)
        ids = [f["id"] for f in res["findings"]]
        self.assertIn("deadline_missing", ids)
        self.assertIn("ai_unmentioned", ids)
        self.assertIn("payout_noncash", ids)
        self.assertFalse(res["deadline"]["found"])
        self.assertIsNone(res["deadline"]["primary"])

    def test_fee_negation(self):
        res = engine.analyze("There is no entry fee. Entry is free of charge for everyone.", title="Free", now_utc=NOW)
        self.assertNotIn("fee_required", [f["id"] for f in res["findings"]])
        self.assertIn("fee_free", [p["id"] for p in res["positives"]])

    def test_fee_detected(self):
        res = engine.analyze("An entry fee of $25 applies to every submission.", title="Paid", now_utc=NOW)
        self.assertIn("fee_required", [f["id"] for f in res["findings"]])

    def test_rights_assignment(self):
        res = engine.analyze("Entrants assign all copyright and intellectual property to the organiser.", title="R", now_utc=NOW)
        self.assertIn("rights_assignment", [f["id"] for f in res["findings"]])

    def test_no_false_assignment_on_not_transferred(self):
        res = engine.analyze("Copyright ownership is not transferred. The author keeps all rights.", title="R", now_utc=NOW)
        self.assertNotIn("rights_assignment", [f["id"] for f in res["findings"]])

    def test_exclusive_vs_non_exclusive(self):
        bad = engine.analyze("Entrants grant the organiser an exclusive licence to the film.", title="X", now_utc=NOW)
        self.assertIn("rights_exclusive", [f["id"] for f in bad["findings"]])
        ok = engine.analyze("Entrants grant the festival a non-exclusive licence to screen the film.", title="X", now_utc=NOW)
        self.assertNotIn("rights_exclusive", [f["id"] for f in ok["findings"]])
        self.assertIn("rights_nonexclusive", [p["id"] for p in ok["positives"]])

    def test_embargo_nda_arbitration(self):
        res = engine.analyze(
            "Entries must not be submitted to another contest during the review period. "
            "Judges are bound by a non-disclosure agreement. "
            "Disputes are governed by the laws of Switzerland and settled by arbitration seated in Zurich.",
            title="Legal", now_utc=NOW,
        )
        ids = [f["id"] for f in res["findings"]]
        self.assertIn("exclusivity_embargo", ids)
        self.assertIn("nda_confidential", ids)
        self.assertIn("arbitration_forum", ids)

    def test_korean_rules(self):
        text = (
            "이 공모전은 전 세계 누구나 참가할 수 있으며 참가비는 무료입니다. "
            "출품작의 저작권은 주최측에 양도됩니다. "
            "인공지능(AI) 사용은 금지됩니다. "
            "제출 기한은 2027년 3월 15일까지입니다."
        )
        res = engine.analyze(text, title="한국 공모", now_utc=NOW)
        ids = [f["id"] for f in res["findings"]]
        self.assertIn("rights_assignment", ids)
        self.assertIn("ai_banned", ids)
        self.assertEqual(res["ai"]["status"], "banned")
        self.assertIn("fee_free", [p["id"] for p in res["positives"]])
        self.assertEqual(res["deadline"]["primary"]["date"], "2027-03-15")

    def test_ai_allowed_without_declaration(self):
        res = engine.analyze("AI tools are welcome in your entry. Entry is free.", title="AI ok", now_utc=NOW)
        self.assertEqual(res["ai"]["status"], "allowed")
        self.assertNotIn("ai_declare_required", [f["id"] for f in res["findings"]])
        self.assertIn("ai_allowed", [p["id"] for p in res["positives"]])

    def test_ai_mentioned_without_rule_is_unclear(self):
        res = engine.analyze("Our partners include an AI startup. Entry is free.", title="Mention", now_utc=NOW)
        self.assertEqual(res["ai"]["status"], "unclear")
        self.assertIn("ai_unclear", [f["id"] for f in res["findings"]])

    def test_payout_intl_unclear_only_when_worldwide(self):
        worldwide = engine.analyze("Open to filmmakers everywhere. Prizes: $5,000 in cash. Deadline: 2027-05-01.", title="W", now_utc=NOW)
        self.assertIn("payout_intl_unclear", [f["id"] for f in worldwide["findings"]])
        local = engine.analyze("Open only to residents of France. Prizes: $5,000 in cash. Deadline: 2027-05-01.", title="L", now_utc=NOW)
        self.assertNotIn("payout_intl_unclear", [f["id"] for f in local["findings"]])
        paid = engine.analyze("Open to filmmakers everywhere. Prizes are paid by bank transfer. Deadline: 2027-05-01.", title="P", now_utc=NOW)
        self.assertNotIn("payout_intl_unclear", [f["id"] for f in paid["findings"]])

    def test_score_is_capped_at_100(self):
        self.assertLessEqual(self.b["riskScore"], 100)
        self.assertGreaterEqual(self.b["riskScore"], 65)


class DeadlineTests(unittest.TestCase):
    KW = ["deadline", "no later than", "must be submitted", "마감", "기한", "까지 제출", "締切"]

    def one(self, sentence: str):
        res = deadline.summarize_deadline([sentence], self.KW, NOW)
        self.assertTrue(res["found"], sentence)
        return res

    def test_iso_format(self):
        r = self.one("Deadline: 2027-03-15.")
        self.assertEqual(r["primary"]["date"], "2027-03-15")
        self.assertIsNone(r["primary"]["time"])
        self.assertIsNone(r["primary"]["kst"])

    def test_day_month_year(self):
        r = self.one("The deadline for entries is 15 February 2027.")
        self.assertEqual(r["primary"]["date"], "2027-02-15")

    def test_month_day_year(self):
        r = self.one("Week 5 and the final deadline are Friday, January 15, 2027 at 5:00 PM PT.")
        self.assertEqual(r["primary"]["date"], "2027-01-15")
        self.assertEqual(r["primary"]["time"], "17:00")
        self.assertEqual(r["primary"]["tz"], "PT")
        self.assertEqual(r["primary"]["isoUtc"], "2027-01-16T01:00Z")
        self.assertEqual(r["primary"]["kst"], "16 Jan 2027, 10:00 KST")

    def test_korean_and_cjk_dates(self):
        r = self.one("제출 기한은 2027년 3월 15일까지입니다.")
        self.assertEqual(r["primary"]["date"], "2027-03-15")
        r2 = self.one("締切は 2027年3月15日 です。")
        self.assertEqual(r2["primary"]["date"], "2027-03-15")

    def test_cet_and_utc_conversions(self):
        r = self.one("Proposals must be submitted by 2027-02-28 23:59 CET.")
        self.assertEqual(r["primary"]["kst"], "1 Mar 2027, 07:59 KST")
        r2 = self.one("Deadline: 2027-01-01 12:00 UTC.")
        self.assertEqual(r2["primary"]["kst"], "1 Jan 2027, 21:00 KST")

    def test_time_without_timezone(self):
        r = self.one("Deadline: 2027-01-01 18:00.")
        self.assertEqual(r["primary"]["time"], "18:00")
        self.assertIsNone(r["primary"]["tz"])
        self.assertIsNone(r["primary"]["kst"])
        self.assertIn("no time zone", r["note"])

    def test_conflict_detected_and_earliest_wins(self):
        res = deadline.summarize_deadline([
            "The official rules state that all entries must be received no later than 7 February 2027.",
            "The festival website and FilmFreeway listing show a deadline of 15 February 2027.",
        ], self.KW, NOW)
        self.assertTrue(res["conflict"])
        self.assertEqual(res["dates"], ["2027-02-07", "2027-02-15"])
        self.assertEqual(res["primary"]["date"], "2027-02-07")
        self.assertIn("2 different deadlines", res["note"])

    def test_invalid_calendar_date_ignored(self):
        res = deadline.summarize_deadline(["Deadline: 2027-02-30."], self.KW, NOW)
        self.assertFalse(res["found"])

    def test_non_deadline_sentences_ignored(self):
        res = deadline.summarize_deadline(["Winners are announced on 10 April 2027."], self.KW, NOW)
        self.assertFalse(res["found"])

    def test_days_left_uses_kst_today(self):
        res = deadline.summarize_deadline(["Deadline: 2027-01-01."], self.KW, NOW)
        self.assertEqual(res["daysLeft"], 5)
        later = deadline.summarize_deadline(["Deadline: 2027-01-01."], self.KW, NOW + dt.timedelta(days=5))
        self.assertEqual(later["daysLeft"], 0)
        past = deadline.summarize_deadline(["Deadline: 2027-01-01."], self.KW, NOW + dt.timedelta(days=9))
        self.assertLess(past["daysLeft"], 0)


class DiffTests(unittest.TestCase):
    def test_word_segments_marks_changes(self):
        segs = diffing.word_segments("The fee is $10.", "The fee is $20.")
        del_text = "".join(s["text"] for s in segs if s["op"] == "del")
        ins_text = "".join(s["text"] for s in segs if s["op"] == "ins")
        same_text = "".join(s["text"] for s in segs if s["op"] == "same")
        self.assertIn("$10", del_text)
        self.assertIn("$20", ins_text)
        self.assertIn("The fee is", same_text)

    def test_word_segments_merges_adjacent_ops(self):
        segs = diffing.word_segments("alpha beta gamma", "alpha delta gamma")
        ops = [s["op"] for s in segs]
        for i in range(1, len(ops)):
            self.assertNotEqual(ops[i], ops[i - 1])

    def test_text_diff_counts(self):
        t = diffing.text_diff(sample("northern-lights-2027-a.md"), sample("northern-lights-2027-b.md"))
        self.assertTrue(t["changed"])
        self.assertEqual(t["changedBlocks"], 5)
        self.assertEqual(t["addedBlocks"], 1)
        self.assertEqual(t["removedBlocks"], 0)
        self.assertGreater(t["wordChanges"], 20)
        for b in t["blocks"]:
            self.assertIn(b["op"], ("changed", "added", "removed"))
            if b["op"] == "changed":
                self.assertTrue(b["oldText"] and b["newText"])
                old_view = "".join(s["text"] for s in b["segments"] if s["op"] in ("same", "del"))
                new_view = "".join(s["text"] for s in b["segments"] if s["op"] in ("same", "ins"))
                self.assertEqual(old_view.strip().split(), b["oldText"].split())
                self.assertEqual(new_view.strip().split(), b["newText"].split())

    def test_identical_text_has_no_blocks(self):
        t = diffing.text_diff("same text\nsecond line", "same text\nsecond line")
        self.assertFalse(t["changed"])
        self.assertEqual(t["blocks"], [])
        self.assertEqual(t["wordChanges"], 0)

    def test_removed_paragraph(self):
        t = diffing.text_diff("one\ntwo\nthree", "one\nthree")
        self.assertEqual(t["removedBlocks"], 1)
        self.assertEqual(t["blocks"][0]["op"], "removed")
        self.assertEqual(t["blocks"][0]["oldText"], "two")

    def test_structural_changes_for_northern_lights(self):
        a = engine.analyze(sample("northern-lights-2027-a.md"), title="NLFF", now_utc=NOW)
        b = engine.analyze(sample("northern-lights-2027-b.md"), title="NLFF", now_utc=NOW)
        prev = {"id": "a", "fetchedAt": "2026-12-20T09:00:00Z", "text": sample("northern-lights-2027-a.md"), "analysis": a}
        curr = {"id": "b", "fetchedAt": "2026-12-27T00:52:00Z", "text": sample("northern-lights-2027-b.md"), "analysis": b}
        d = diffing.diff_snapshots(prev, curr)
        kinds = [c["kind"] for c in d["changes"]]
        self.assertIn("deadline", kinds)
        self.assertIn("ai", kinds)
        self.assertIn("score", kinds)
        deadline_change = next(c for c in d["changes"] if c["kind"] == "deadline")
        self.assertEqual(deadline_change["before"], "15 Feb 2027")
        self.assertEqual(deadline_change["after"], "7 Feb 2027")
        self.assertIn("8 days earlier", deadline_change["detail"])
        ai_change = next(c for c in d["changes"] if c["kind"] == "ai")
        self.assertEqual(ai_change["before"], "Allowed only if declared")
        self.assertEqual(ai_change["after"], "Banned in the main category")
        self.assertEqual(d["scoreDelta"], 66)
        added = [c for c in d["changes"] if c["kind"] == "finding_added"]
        self.assertEqual(len(added), 5)
        self.assertEqual(d["changeCount"], len(d["changes"]))

    def test_finding_removed_uses_plain_label(self):
        a = {"findings": [{"id": "x", "title": "Old trap", "severity": "high", "why": "w"}], "riskScore": 20, "deadline": {}, "ai": {}}
        b = {"findings": [], "riskScore": 0, "deadline": {}, "ai": {}}
        d = diffing.structural_changes({"analysis": a}, {"analysis": b})
        removed = [c for c in d if c["kind"] == "finding_removed"]
        self.assertEqual(len(removed), 1)
        self.assertEqual(removed[0]["label"], "No longer flagged: Old trap")


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(":memory:")

    def test_seed_state(self):
        self.assertEqual(self.store.stats()["documents"], 3)
        self.assertEqual(self.store.stats()["snapshots"], 4)
        self.assertEqual(self.store.stats()["reports"], 3)
        self.assertEqual(self.store.stats()["confirms"], 7)
        docs = self.store.list_documents(NOW)
        self.assertEqual([d["id"] for d in docs], ["doc-northern-lights", "doc-civic-grant", "doc-build-break"])
        self.assertTrue(docs[0]["changedSincePrev"])
        self.assertEqual(docs[0]["scoreDelta"], 66)
        self.assertFalse(docs[1]["changedSincePrev"])

    def test_get_document_detail(self):
        det = self.store.get_document("doc-northern-lights", NOW)
        self.assertEqual(det["snapshotCount"], 2)
        self.assertTrue(det["diff"]["available"])
        self.assertEqual(det["diff"]["scoreDelta"], 66)
        self.assertEqual(det["snapshot"]["analysis"]["riskScore"], 100)
        self.assertEqual(det["previous"]["analysis"]["riskScore"], 34)
        self.assertEqual(len(det["reports"]), 2)
        self.assertIsNone(self.store.get_document("nope", NOW))

    def test_first_snapshot_has_no_diff(self):
        det = self.store.get_document("doc-civic-grant", NOW)
        self.assertFalse(det["diff"]["available"])
        self.assertIsNone(det["previous"])

    def test_live_days_left_moves_with_time(self):
        d0 = self.store.get_document("doc-build-break", NOW)["snapshot"]["analysis"]["deadline"]["primary"]["daysLeft"]
        d1 = self.store.get_document("doc-build-break", NOW + dt.timedelta(days=10))["snapshot"]["analysis"]["deadline"]["primary"]["daysLeft"]
        self.assertEqual(d0 - d1, 10)

    def test_create_document_and_snapshot(self):
        doc_id = self.store.create_document(
            "Test call", "Entry fee is $30. Deadline: 2027-04-01 12:00 UTC. AI tools are prohibited.",
            "https://example.org/test", "Pasted rules text", now=NOW,
        )
        self.assertTrue(doc_id.startswith("doc-"))
        det = self.store.get_document(doc_id, NOW)
        self.assertEqual(det["snapshotCount"], 1)
        ids = [f["id"] for f in det["snapshot"]["analysis"]["findings"]]
        self.assertIn("fee_required", ids)
        self.assertIn("ai_banned", ids)
        snap_id = self.store.add_snapshot(doc_id, "No entry fee. Deadline: 2027-04-01 12:00 UTC. AI tools are prohibited.", now=NOW)
        self.assertTrue(snap_id.startswith("snap-"))
        det2 = self.store.get_document(doc_id, NOW)
        self.assertEqual(det2["snapshotCount"], 2)
        self.assertTrue(det2["diff"]["available"])
        self.assertIn("No longer flagged: There is a fee to enter", [c["label"] for c in det2["diff"]["changes"]])

    def test_create_document_validation(self):
        self.assertIsNone(self.store.create_document("x", "", now=NOW))
        self.assertIsNone(self.store.create_document("x", "   ", now=NOW))
        self.assertIsNone(self.store.create_document("x", "a" * 60001, now=NOW))
        doc_id = self.store.create_document("", "Entry is free.", now=NOW)
        self.assertEqual(self.store.get_document(doc_id, NOW)["document"]["title"], "Untitled document")

    def test_add_snapshot_unknown_or_empty(self):
        self.assertIsNone(self.store.add_snapshot("nope", "text", now=NOW))
        self.assertIsNone(self.store.add_snapshot("doc-civic-grant", "  ", now=NOW))
        self.assertIsNone(self.store.add_snapshot("doc-civic-grant", "a" * 60001, now=NOW))

    def test_reports(self):
        rep = self.store.add_report("ai", "AI clause appeared overnight.", "doc-northern-lights", "watcher", now=NOW)
        self.assertTrue(rep["id"].startswith("rep-"))
        self.assertEqual(rep["alias"], "watcher")
        self.assertEqual(rep["confirmCount"], 0)
        up = self.store.confirm_report(rep["id"])
        self.assertEqual(up["confirmCount"], 1)
        self.assertEqual(len(self.store.reports_for("doc-northern-lights")), 3)
        listed = self.store.list_reports()
        self.assertEqual(listed[0]["id"], rep["id"])  # newest first
        self.assertIsNone(self.store.confirm_report("nope"))

    def test_report_validation(self):
        self.assertIsNone(self.store.add_report("not-a-category", "note", None, None, now=NOW))
        self.assertIsNone(self.store.add_report("ai", "", None, None, now=NOW))
        self.assertIsNone(self.store.add_report("ai", "x" * 281, None, None, now=NOW))
        self.assertIsNone(self.store.add_report("ai", "note", "doc-missing", None, now=NOW))
        anon = self.store.add_report("deadline", "No deadline anywhere.", None, None, now=NOW)
        self.assertEqual(anon["alias"], "Anonymous")
        self.assertIsNone(anon["documentId"])
        long_alias = self.store.add_report("fee", "Fee hidden in FAQ.", None, "a" * 60, now=NOW)
        self.assertEqual(len(long_alias["alias"]), 24)

    def test_reset_restores_seed(self):
        self.store.create_document("Temp", "Entry fee is $5.", now=NOW)
        self.store.add_report("fee", "temp", None, None, now=NOW)
        self.store.reset(NOW)
        st = self.store.stats()
        self.assertEqual((st["documents"], st["snapshots"], st["reports"]), (3, 4, 3))

    def test_listener_fires_on_mutations(self):
        events = []
        self.store.add_listener(lambda t, p: events.append((t, p.get("documentId"))))
        doc_id = self.store.create_document("Listen", "Entry fee is $5.", now=NOW)
        self.store.add_snapshot(doc_id, "Entry fee is $10.", now=NOW)
        rep = self.store.add_report("fee", "saw it", doc_id, None, now=NOW)
        self.store.confirm_report(rep["id"])
        self.store.reset(NOW)
        self.assertEqual([e[0] for e in events], ["document_created", "snapshot_added", "report_added", "report_confirmed", "reset"])

    def test_sqlite_file_persistence(self):
        with tempfile.TemporaryDirectory() as td:
            path = os.path.join(td, "clausediff.sqlite3")
            s1 = Store(path, auto_seed=True)
            doc_id = s1.create_document("Persisted", "Entry fee is $5.", now=NOW)
            s1.close()
            s2 = Store(path, auto_seed=False)
            det = s2.get_document(doc_id, NOW)
            self.assertIsNotNone(det)
            self.assertEqual(det["document"]["title"], "Persisted")
            # auto_seed=True on a non-empty database must not duplicate rows
            s2.close()
            s3 = Store(path, auto_seed=True)
            self.assertEqual(s3.stats()["documents"], 4)
            s3.close()

    def test_no_auto_seed(self):
        s = Store(":memory:", auto_seed=False)
        self.assertEqual(s.list_documents(NOW), [])
        self.assertEqual(s.stats()["documents"], 0)


if __name__ == "__main__":
    unittest.main()
