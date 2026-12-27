# ClauseDiff

**Organisers edit the rules. ClauseDiff catches the clause that costs you the prize.**

ClauseDiff is a realtime web app that reads contest, hackathon and grant rules, flags the traps that quietly disqualify you or take your rights (AI bans, copyright grabs, hidden fees, conflicting deadlines, "prize is a gift card" fine print), and diffs every edit the organiser makes after you first checked.

**Live app:** https://unique-boar-93.convex.site

Built for **Build Break** (Convex.dev, December 14 2026 - January 15 2027) with **Convex** and **Firecrawl**. No LLM runs at runtime: the rulebook is deterministic, so the same text always produces the same findings, quotes and risk score.

![ClauseDiff desktop preview](preview-desktop.png)

![ClauseDiff mobile preview](preview-mobile.png)

## What it does

- **Reads any rules text in seconds.** Paste the rules, or let Firecrawl fetch the page. You get a 0-100 risk score, a verdict (TRAP ALERT / HIGH RISK / CHECK CAREFULLY / LOOKS CLEAR), the deadline converted to KST, and the AI policy at a glance.
- **Quotes every finding.** Each trap shows the exact sentence it came from, with the matched words highlighted, a plain-language reason, and the one question to ask the organiser in writing.
- **Catches deadline conflicts.** Two different dates in the same document (rules PDF says 7 February, the website and listing say 15 February) are flagged, and the earliest one is used for the countdown.
- **Converts times across zones.** "Friday, January 15, 2027 at 5:00 PM PT" is shown as 16 Jan 2027, 10:00 KST, with a note that standard-time offsets are used.
- **Diffs what changed.** Take a second snapshot and ClauseDiff shows a tracked-changes view (word-level `<del>` / `<ins>`), plus a structured "what moved" summary: deadline moved 8 days earlier, AI policy changed from "allowed only if declared" to "banned in the main category", five new traps, risk score +66.
- **Draws up the email.** An inquiry draft is generated from the questions for the organiser, ready to copy.
- **Community trap reports, live.** Short warnings attached to documents; a confirm button counts agreement. New reports and confirmations appear in every open tab instantly through Convex reactive queries.
- **Green flags too.** Free entry, open worldwide, non-exclusive licence, copyright kept and AI allowed (with declaration) are listed so you can see what is fair.
- **Ships with three sample documents.** Two are synthetic (a film festival whose rules were quietly rewritten between checks, and a grant call full of rights and AI-training traps). The third quotes the public Build Break 2026 FAQ, so you can see the analyser eat its own dog food.

## How it fits Build Break

| Requirement | How ClauseDiff meets it |
| - | - |
| Uses Convex | Schema, indexes, reactive queries, mutations, an action and the static hosting component. See `convex/schema.ts`, `convex/documents.ts`, `convex/reports.ts`, `convex/ingest.ts`, `convex/convex.config.ts` |
| Uses at least one more Build Break partner | **Firecrawl**: `convex/ingest.ts` calls `https://api.firecrawl.dev/v2/scrape` (markdown) to turn a rules page into text for analysis. Works with a Free plan key (1,000 credits/month, no card) and even keyless with lower rate limits |
| Live URL | Deployed with `npm run deploy` (Convex static hosting, `https://<deployment>.convex.site`). No second hosting account, no card |
| Public GitHub repo | This repository |
| `hackathon.md` build log | [`hackathon.md`](hackathon.md) at the repository root, in the Build Break log format |
| App must be new (after 2026-12-14) | First commit 2026-12-27. Nothing existed before |
| Runtime LLM cost | 0. The engine is a deterministic rulebook (regular expressions plus small date/time and diff algorithms). No API keys needed to analyze text |

## Try it in 10 seconds

1. Open the app. The first document, **Northern Lights Short Film Festival 2027**, already shows a diff: between 20 and 27 December the organiser moved the deadline, banned AI from the main category, took a perpetual licence and put shipping on winners.
2. Read the **What changed** panel: the old sentence is struck through, the new words are highlighted, and the change chips summarise the damage (+66 risk).
3. Open **Findings** and press **Copy** on any question, or **Copy email** to take the whole inquiry draft.
4. Open **+ Check a new document**, pick the sample **Festival rules, quietly edited** or paste your own rules, then press **Re-check this document** on it with different text to see your own diff.
5. Post a trap report in **Community trap reports** and watch it appear in a second tab without reloading.

## How the engine works

The rulebook lives in `app/clausediff/rules.json`:

- **18 rules** across AI policy, deadline, rights, payout, fees, extra cost, eligibility, newness, exclusivity, data and disputes.
- **Engine-level checks**: AI policy classification (banned / allowed only if declared / allowed / mentioned but unclear / not mentioned), deadline extraction with conflict detection, and "payment to overseas winners is not explained".
- **4 green flags**: free to enter, open worldwide, non-exclusive licence, copyright stays with the creator.
- **Risk score** = sum of finding weights, capped at 100. Bands: 65+ TRAP ALERT, 40+ HIGH RISK, 18+ CHECK CAREFULLY, below 18 LOOKS CLEAR.

Each finding carries the sentence it matched (`quote`), the matched words (`match`), the reason (`why`) and the question to ask (`question`). Rules are data; the engine code is small and pure.

| Language | Files | Used by |
| - | - | - |
| TypeScript | `convex/lib/analyzer.ts`, `convex/lib/deadline.ts`, `convex/lib/diff.ts`, generated `convex/lib/rules.ts` | Convex deployment (queries, mutations, actions) |
| Python | `app/clausediff/engine.py`, `deadline.py`, `diffing.py`, `store.py` | Zero-install local demo (`app/`) and the 81-test suite |

`app/tools/sync_rules.py` generates `convex/lib/rules.ts` and `convex/lib/samples.ts` from the Python sources, and `scripts/parity-check.mjs` proves that the TypeScript and Python engines produce identical JSON for all four sample snapshots and the diff.

### Packages

- `@convex-dev/static-hosting`: serves the built Vite app from the same Convex deployment at `https://<deployment>.convex.site`. Registered in `convex/convex.config.ts`.
- `convex`, `react`, `react-dom`, `vite`, `@vitejs/plugin-react`: app runtime and build.

## Architecture

```
Browser (React 19 + Vite)
  |  useQuery / useMutation / useAction  (WebSocket, reactive)
  v
Convex deployment
  documents.ts  list, get, analyzeNew, addSnapshot, seedDemo, resetDemo
  reports.ts    list, add, confirm
  ingest.ts     scanUrl  ->  https://api.firecrawl.dev/v2/scrape  ->  analyzeNew
  lib/          analyzer.ts, deadline.ts, diff.ts, rules.ts (generated), samples.ts (generated)
  schema.ts     documents, snapshots (by_document_and_seq), reports (by_created, by_document)
  convex.config.ts  static hosting component (serves dist/ at /)
  ^
  |  same rulebook, parity-checked
app/ (Python reference demo: Flask + SQLite + Server-Sent Events)
```

The local Flask app mirrors the Convex app: same rulebook, same API shape, same UI markup and CSS (`app/static/style.css` and `src/styles.css` share the stylesheet). It stands in for Convex reactive queries with a tiny Server-Sent-Events stream, so the whole product can be demonstrated, tested and screenshotted with zero accounts and zero keys.

## Quickstart

### A. Local demo without accounts or Node (Python 3.10+)

```bash
cd app
python3 app.py            # http://127.0.0.1:8080, SQLite demo data
python3 -m unittest discover -s tests -v   # 81 tests
```

Use `CLAUSEDIFF_STORE=memory python3 app.py` for an in-memory database.

### B. Convex + Vite (the deployed app)

Requires Node 20+ and a free Convex account (no card: Convex Free plan).

```bash
npm install
npx convex dev --once     # sign in, creates a dev deployment, writes .env.local and convex/_generated/
npm run dev               # Vite dev server at http://localhost:5173
npm run deploy            # builds, deploys the backend, uploads dist/ -> https://<deployment>.convex.site
```

- `npx convex dev` (without `--once`) keeps watching and regenerating `convex/_generated/` while you edit.
- The first time anyone opens the live URL, the empty database is seeded with the three sample documents and three trap reports (`documents.seedDemo`). **Reset demo** restores them.
- Optional: set `FIRECRAWL_API_KEY` in the Convex dashboard (Free plan, no card) for higher Firecrawl rate limits. Without it, "Fetch URL with Firecrawl" still works keyless.

### Verification commands

```bash
cd app && python3 -m unittest discover -s tests -v        # 81 tests
python3 app/tools/sync_rules.py --check                   # rules.ts / samples.ts in sync
node scripts/parity-check.mjs                             # TypeScript vs Python engine parity
npx tsc --noEmit                                          # Convex function types (after codegen)
npx vite build                                            # production frontend build
```

With the local server running (`python3 app/app.py`), these Playwright scripts check the UI:

```bash
python3 app/tools/capture_previews.py --base-url http://127.0.0.1:8080 --out .
python3 qc/overlap_check.py --base-url http://127.0.0.1:8080
python3 app/tools/verify_realtime.py --base-url http://127.0.0.1:8080 --out .
```

## Limits, honestly

- **Not legal advice.** ClauseDiff is a careful reader, not a lawyer. It flags clauses by pattern and points you to the exact sentence so you can judge.
- **Rule-based reading has blind spots.** A rule only fires when its wording appears in one sentence. New phrasings can be missed; add a pattern to `rules.json` and rerun `sync_rules.py`.
- **Time zones use standard-time offsets** (PT = UTC-8, CET = UTC+1, and so on). Daylight-saving zones are not adjusted, and the UI says so next to every converted time.
- **Deadline detection needs a deadline word** in the sentence (deadline, due, no later than, closes on, must be submitted, 마감, 기한, 締切 and similar). Dates in other sentences are ignored.
- **The sample documents are synthetic** except the Build Break 2026 excerpt, which quotes the public event FAQ.
- **No accounts.** Everyone shares one workspace per deployment; the alias on a trap report is self-chosen and not verified. A real listing site would add Convex Auth and per-user watch lists.

## AI tools disclosure

ClauseDiff was built with an AI coding assistant (code, tests, rulebook and docs were drafted with it and verified by the test suite, the parity check, the TypeScript/Vite build and Playwright browser checks recorded in this repository). The app itself calls no AI model at runtime.

## License

MIT. See [LICENSE](LICENSE).
