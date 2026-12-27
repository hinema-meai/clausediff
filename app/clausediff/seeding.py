"""Bundled demo data for ClauseDiff (3 sample documents, 5 snapshots, 3 reports).

Sample 1 is synthetic (a festival whose rules quietly changed between checks).
Sample 2 is synthetic (a grant with rights, AI-training and residency traps).
Sample 3 quotes the public Build Break 2026 event FAQ/terms excerpts.
"""
from __future__ import annotations

import os

_SAMPLES_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "samples")


def read_sample(name: str) -> str:
    path = os.path.join(_SAMPLES_DIR, name)
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def seed_documents() -> list[dict]:
    return [
        {
            "id": "doc-northern-lights",
            "title": "Northern Lights Short Film Festival 2027",
            "url": "https://example.org/northern-lights/rules",
            "source": "Pasted rules text",
            "snapshots": [
                {"id": "snap-nl-a", "file": "northern-lights-2027-a.md", "fetchedAt": "2026-12-20T09:00:00Z"},
                {"id": "snap-nl-b", "file": "northern-lights-2027-b.md", "fetchedAt": "2026-12-27T00:52:00Z"},
            ],
        },
        {
            "id": "doc-civic-grant",
            "title": "Civic Tech Impact Grant 2027",
            "url": "https://example.org/civic-tech-grant/call",
            "source": "Pasted rules text",
            "snapshots": [
                {"id": "snap-grant-1", "file": "civic-tech-grant-2027.md", "fetchedAt": "2026-12-26T05:30:00Z"},
            ],
        },
        {
            "id": "doc-build-break",
            "title": "Build Break 2026 (Convex.dev) — event terms",
            "url": "https://buildbreak.sh/",
            "source": "Public FAQ excerpts",
            "snapshots": [
                {"id": "snap-bb-1", "file": "build-break-2026.md", "fetchedAt": "2026-12-27T00:58:00Z"},
            ],
        },
    ]


def seed_reports() -> list[dict]:
    return [
        {
            "id": "rep-seed-1", "document_id": "doc-northern-lights", "category": "deadline",
            "note": "Rules page says 7 February but the festival website and FilmFreeway still say 15 February. Ask which one is final before you pay for subtitles.",
            "alias": "festival-watcher", "confirm_count": 4, "created_at": "2026-12-27T00:55:00Z",
        },
        {
            "id": "rep-seed-2", "document_id": "doc-civic-grant", "category": "data",
            "note": "Clause 5 lets the foundation train machine learning models on everything you submit. I asked and they confirmed it includes the code.",
            "alias": "civic-hacker", "confirm_count": 2, "created_at": "2026-12-26T06:10:00Z",
        },
        {
            "id": "rep-seed-3", "document_id": "doc-northern-lights", "category": "ai",
            "note": "AI films moved to the Special Award only. My narration tool counted as AI use, so it had to be declared in the form.",
            "alias": "night-owl", "confirm_count": 1, "created_at": "2026-12-27T00:59:00Z",
        },
    ]
