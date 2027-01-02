# Hackathon log

- **Project:** ClauseDiff
- **Event:** Build Break
- **What it does:** Reads contest, hackathon and grant rules, flags trap clauses (AI bans, rights grabs, hidden fees, conflicting deadlines) with quoted evidence, and diffs every edit an organiser makes between snapshots.
- **Live app:** https://unique-boar-93.convex.site
- **Repo:** https://github.com/hinema-meai/clausediff
- **Frontend:** Convex static hosting
- **Convex deployment:** https://unique-boar-93.convex.cloud
- **Components:** @convex-dev/static-hosting
- **Partner stack:** convex, firecrawl
- **Convex features:** schema, tables, indexes, queries, mutations, actions, realtime queries
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-27T01:20:00Z
- **Last updated:** 2027-01-01T08:12:00Z

## Partner evidence

- **Convex:** schema, indexes, reactive queries and mutations for documents, snapshots and trap reports (`convex/schema.ts`, `convex/documents.ts`, `convex/reports.ts`); Firecrawl scrape action that calls a mutation (`convex/ingest.ts`); reactive useQuery subscriptions and mutations in the React app (`src/App.jsx`, `src/main.jsx`); static hosting component registered in the app (`convex/convex.config.ts`); deterministic analyzer bundled into the functions (`convex/lib/analyzer.ts`, `convex/lib/deadline.ts`, `convex/lib/diff.ts`)
- **Firecrawl:** scrapes a rules page to markdown before analysis (`convex/ingest.ts`)

## Log

### 2026-12-27 - working tree
Started and finished the first working version as a brand new app. Wrote the deterministic rulebook (18 rules, 4 green flags, AI policy classification, deadline extraction with time-zone conversion and conflict detection) with a Python reference engine, SQLite store, snapshot diffing and inquiry draft (`app/clausediff/rules.json`, `app/clausediff/engine.py`, `app/clausediff/deadline.py`, `app/clausediff/diffing.py`, `app/clausediff/store.py`). Added the Flask demo with Server-Sent-Events realtime, dialogs to scan a new document and re-check an existing one, and an inline community trap report form (`app/app.py`, `app/templates/index.html`, `app/static/app.js`, `app/static/style.css`). Built the Convex backend: documents, snapshots and reports tables with indexes; analyzeNew, addSnapshot, seedDemo and resetDemo mutations; reactive list and get queries; report add and confirm; and a Firecrawl URL scrape action (`convex/schema.ts`, `convex/documents.ts`, `convex/reports.ts`, `convex/ingest.ts`). Built the React frontend with useQuery, useMutation and useAction, and registered the static hosting component (`src/App.jsx`, `src/main.jsx`, `convex/convex.config.ts`). Generated `convex/lib/rules.ts` and `convex/lib/samples.ts` from the Python sources and added a TypeScript-vs-Python parity check (`app/tools/sync_rules.py`, `scripts/parity-check.mjs`). Verified with 81 Python tests, the parity check, tsc --noEmit, vite build and Playwright desktop and mobile captures (`app/tests/`, `qc/`).

### 2026-12-28 - deployed to production
Created the Convex project `clausediff` and ran `npx convex dev --once` (schema, indexes, queries, mutations, the Firecrawl action and the static-hosting component pushed to the dev deployment `reminiscent-mockingbird-394`). Then ran `npm run deploy`: Vite built the React frontend against the production Convex URL (`https://unique-boar-93.convex.cloud`), the functions and `convex.config.ts` were deployed to the production deployment, and `dist/` (index.html, one CSS and one JS bundle) was uploaded to Convex static hosting at https://unique-boar-93.convex.site.

Checks re-run on Node 22.24.0 before the push: 81 Python tests OK, `python3 app/tools/sync_rules.py --check` OK, `node scripts/parity-check.mjs` ok true (4 analyses + diff), `npx tsc --noEmit` clean, `vite build` OK.

Live URL verified end to end: the first load seeded the three sample documents and three trap reports (`documents.seedDemo`); the Northern Lights document showed risk 100, the +66 tracked-changes diff and 9 findings; "Check a new document" with the Grant call sample ran the Convex mutation and added a 100/100 TRAP ALERT document with 9 findings and the CET-to-KST deadline conversion; the `ingest:scanUrl` action fetched https://buildbreak.sh/index.md through Firecrawl (`/v2/scrape`, keyless, no FIRECRAWL_API_KEY set) and analysed 6,452 characters of markdown; "Reset demo" restored the seeded state (3 documents, 3 reports).

### 2027-01-01 - 137a15e
Week 3 submission check; no code changes since the 2026-12-27 deploy. Re-checked the live app at https://unique-boar-93.convex.site: the page returns 200, its JS and CSS bundles load, and the Convex deployment reports running; the deployed bundle carries the same interface text as `src/App.jsx`. Re-ran the 81 Python tests and `app/tools/sync_rules.py --check` on a fresh copy of this repository: all pass and the generated rules stay in sync (`app/tests/`, `convex/lib/rules.ts`).
