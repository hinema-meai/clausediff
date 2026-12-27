import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { SAMPLES } from "../convex/lib/samples";

const FALLBACK_CATEGORIES = {
  ai: { label: "AI policy" }, deadline: { label: "Deadline" }, rights: { label: "Rights" },
  payout: { label: "Payout" }, fee: { label: "Fees" }, cost: { label: "Extra cost" },
  eligibility: { label: "Eligibility" }, newness: { label: "Newness" },
  exclusivity: { label: "Exclusivity" }, data: { label: "Data & training" }, law: { label: "Disputes" },
};
const SEVERITY_LABELS = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };

// ---------- formatting (same helpers as app/static/app.js) ----------
const KST_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});
const KST_DATE_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", day: "numeric", month: "short", year: "numeric" });

function fmtKst(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || "");
  return KST_FMT.format(d) + " KST";
}
function fmtShort(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || "");
  return KST_DATE_FMT.format(d);
}
function fmtAgo(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}
function daysLeftLabel(n) {
  if (n === null || n === undefined) return "";
  if (n < 0) return "deadline passed";
  if (n === 0) return "due today";
  if (n === 1) return "1 day left";
  return n + " days left";
}
function cleanError(e) {
  const msg = (e && (e.data || e.message)) || String(e);
  return String(msg).replace(/^\[CONVEX [^\]]+\]\s*/, "").replace(/^Error:\s*/, "");
}
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

// ---------- small components ----------
function Highlight({ text, match }) {
  if (!text) return null;
  if (!match) return text;
  const i = text.toLowerCase().indexOf(String(match).toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + match.length)}</mark>
      {text.slice(i + match.length)}
    </>
  );
}

function CopyButton({ className, label, copiedLabel, text }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      className={className}
      type="button"
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1300);
        }
      }}
    >
      {copied ? copiedLabel : label}
    </button>
  );
}

function ChangeChip({ c }) {
  let body = null;
  if (c.kind !== "finding_removed") {
    if (c.before != null && c.after != null) {
      body = (<><span className="c-before">{c.before}</span><span className="c-arrow">→</span><span className="c-after">{c.after}</span></>);
    } else if (c.after != null) {
      body = <span className="c-after">{c.after}</span>;
    } else if (c.before != null) {
      body = <span className="c-before">{c.before}</span>;
    }
  }
  return <span className={`change-chip sev-${c.severity || "info"}`}><span className="c-label">{c.label}</span>{body}</span>;
}

function DiffBlock({ block }) {
  const tag = block.op === "added" ? "added" : block.op === "removed" ? "removed" : "edited";
  const parts = [];
  (block.segments || []).forEach((seg, i) => {
    if (seg.op === "del") parts.push(<del key={i}>{seg.text.replace(/\s+$/, "")}</del>, " ");
    else if (seg.op === "ins") parts.push(<ins key={i}>{seg.text.replace(/\s+$/, "")}</ins>, " ");
    else parts.push(<span key={i}>{seg.text}</span>);
  });
  return (
    <div className={`dblock ${block.op}`}>
      <span className="dblock-tag">{tag}</span>
      {parts}
    </div>
  );
}

function FindingCard({ f, categories, severities }) {
  const catLabel = (categories[f.category] && categories[f.category].label) || f.category;
  const sevLabel = (severities[f.severity] && severities[f.severity].label) || SEVERITY_LABELS[f.severity] || f.severity;
  return (
    <article className={`finding sev-${f.severity}`}>
      <div className="finding-top">
        <span className="sev-label">{sevLabel}</span>
        <span className="cat-tag">{catLabel}</span>
        <span className="weight">{Number(f.weight) > 0 ? `+${Number(f.weight)} pts` : "info"}</span>
      </div>
      <h3 className="finding-title">{f.title}</h3>
      {f.quote ? (
        <p className="quote">
          <span className="qmark">RULES SAY</span>
          <Highlight text={f.quote} match={f.match} />
        </p>
      ) : null}
      <p className="why">{f.why}</p>
      <div className="ask">
        <div className="ask-body">
          <span className="ask-label">Ask the organiser</span>
          <p className="ask-q">{f.question}</p>
        </div>
        <CopyButton className="mini-btn" label="Copy" copiedLabel="Copied ✓" text={f.question} />
      </div>
    </article>
  );
}

// ---------- dialogs ----------
function Dialog({ open, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) { if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", ""); }
    if (!open && dlg.open) { if (typeof dlg.close === "function") dlg.close(); else dlg.removeAttribute("open"); }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog"
      onClose={() => { if (open) onClose(); }}
      onClick={(ev) => { if (ev.target === ref.current) onClose(); }}
    >
      {children}
    </dialog>
  );
}

const SCAN_SAMPLES = [
  { key: "festival", label: "Film festival rules", title: SAMPLES[0].title, url: SAMPLES[0].url, text: SAMPLES[0].snapshots[0].text },
  { key: "edited", label: "Festival rules, quietly edited", title: SAMPLES[0].title + " (updated)", url: SAMPLES[0].url, text: SAMPLES[0].snapshots[1].text },
  { key: "grant", label: "Grant call", title: SAMPLES[1].title, url: SAMPLES[1].url, text: SAMPLES[1].snapshots[0].text },
];

function ScanDialog({ open, onClose, onAnalyzeText, onScanUrl, busy, error }) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [localError, setLocalError] = useState("");

  useEffect(() => {
    if (!open) { setLocalError(""); }
  }, [open]);

  function fillSample(s) {
    setTitle(s.title);
    setUrl(s.url);
    setText(s.text);
    setLocalError("");
  }

  function submitText(ev) {
    ev.preventDefault();
    if (!text.trim()) { setLocalError("Paste the rules text first, or pick a sample below."); return; }
    setLocalError("");
    onAnalyzeText(title, url, text);
  }

  function submitUrl() {
    if (!/^https?:\/\//i.test(url.trim())) { setLocalError("Enter a full http(s) URL, or paste the text instead."); return; }
    setLocalError("");
    onScanUrl(url.trim(), title.trim());
  }

  const shownError = localError || error;
  return (
    <Dialog open={open} onClose={onClose}>
      <form onSubmit={submitText} noValidate>
        <div className="dialog-head">
          <h2>Check a new document</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">&times;</button>
        </div>
        <p className="dialog-sub">Paste the full rules or terms, or let Firecrawl fetch the page. Everything is analyzed by a deterministic rulebook.</p>
        <label className="field"><span className="flabel">Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="e.g. Summer Film Festival 2027 - rules" autoComplete="off" />
        </label>
        <label className="field"><span className="flabel">Page URL <span className="opt">optional</span></span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} maxLength={300} placeholder="https://..." autoComplete="off" />
        </label>
        <label className="field"><span className="flabel">Rules text</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={9} maxLength={60000} placeholder="Paste the full rules or terms here..." />
        </label>
        <div className="samples">
          <span className="samples-label">No text handy? Try a sample:</span>
          {SCAN_SAMPLES.map((s) => (
            <button key={s.key} type="button" className="chip-btn" onClick={() => fillSample(s)}>{s.label}</button>
          ))}
        </div>
        {shownError ? <p className="form-error">{shownError}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          {url.trim() ? (
            <button type="button" className="btn ghost" onClick={submitUrl} disabled={busy}>
              {busy ? "Working…" : "Fetch URL with Firecrawl"}
            </button>
          ) : null}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Analyzing…" : "Analyze document"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function RecheckDialog({ open, onClose, detail, onSubmit, busy, error }) {
  const [text, setText] = useState("");
  const [localError, setLocalError] = useState("");
  useEffect(() => {
    if (open) { setText(""); setLocalError(""); }
  }, [open]);
  const shownError = localError || error;
  function submit(ev) {
    ev.preventDefault();
    if (!text.trim()) { setLocalError("Paste the latest version of the rules first."); return; }
    setLocalError("");
    onSubmit(text);
  }
  return (
    <Dialog open={open} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="dialog-head">
          <h2>Re-check this document</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">&times;</button>
        </div>
        <p className="dialog-sub">Paste the page again as it reads today. ClauseDiff stores a new snapshot and shows exactly what changed, word for word.</p>
        {detail ? (
          <p className="recheck-target">
            {detail.document.title} — currently {detail.snapshotCount} snapshot{detail.snapshotCount === 1 ? "" : "s"}, last checked {fmtKst(detail.snapshot.fetchedAt)}
          </p>
        ) : null}
        <label className="field"><span className="flabel">Latest rules text</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={10} maxLength={60000} placeholder="Paste the latest version of the rules here..." />
        </label>
        {shownError ? <p className="form-error">{shownError}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? "Diffing…" : "Save snapshot and diff"}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- main app ----------
export default function App() {
  const docs = useQuery(api.documents.list);
  const reports = useQuery(api.reports.list, { limit: 40 });
  const seedDemo = useMutation(api.documents.seedDemo);
  const resetDemo = useMutation(api.documents.resetDemo);
  const analyzeNew = useMutation(api.documents.analyzeNew);
  const addSnapshot = useMutation(api.documents.addSnapshot);
  const addReport = useMutation(api.reports.add);
  const confirmReport = useMutation(api.reports.confirm);
  const scanUrl = useAction(api.ingest.scanUrl);

  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(window.location.search).get("doc"));
  const [filter, setFilter] = useState("all");
  const [scanOpen, setScanOpen] = useState(false);
  const [recheckOpen, setRecheckOpen] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanError, setScanError] = useState("");
  const [recheckBusy, setRecheckBusy] = useState(false);
  const [recheckError, setRecheckError] = useState("");
  const [reportDraft, setReportDraft] = useState({ category: "ai", note: "", alias: "" });
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState("");
  const seededOnce = useRef(false);

  // First visit on an empty deployment: load the three bundled sample documents.
  useEffect(() => {
    if (docs && docs.length === 0 && !seededOnce.current) {
      seededOnce.current = true;
      seedDemo().catch(() => { seededOnce.current = false; });
    }
  }, [docs, seedDemo]);

  const activeId = useMemo(() => {
    if (!docs || !docs.length) return null;
    if (selectedId && docs.some((d) => d.id === selectedId)) return selectedId;
    return docs[0].id;
  }, [docs, selectedId]);

  const detail = useQuery(api.documents.get, activeId ? { id: activeId } : "skip");

  function selectDoc(id) {
    if (!id || id === activeId) return;
    setSelectedId(id);
    setFilter("all");
    try { window.history.replaceState(null, "", "?doc=" + encodeURIComponent(id)); } catch { /* ignore */ }
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  async function openScan() {
    setScanError("");
    setScanOpen(true);
  }
  async function openRecheck() {
    setRecheckError("");
    setRecheckOpen(true);
  }

  async function handleAnalyzeText(title, url, text) {
    setScanBusy(true);
    setScanError("");
    try {
      const docId = await analyzeNew({ title: title.trim() || "Untitled document", url: url.trim(), text, source: "Pasted rules text" });
      setSelectedId(docId);
      setFilter("all");
      setScanOpen(false);
      window.scrollTo({ top: 0, behavior: "auto" });
    } catch (e) {
      setScanError(cleanError(e));
    } finally {
      setScanBusy(false);
    }
  }

  async function handleScanUrl(url, title) {
    setScanBusy(true);
    setScanError("");
    try {
      const res = await scanUrl({ url, title: title || undefined });
      setSelectedId(res.documentId);
      setFilter("all");
      setScanOpen(false);
      window.scrollTo({ top: 0, behavior: "auto" });
    } catch (e) {
      setScanError(cleanError(e));
    } finally {
      setScanBusy(false);
    }
  }

  async function handleAddSnapshot(text) {
    if (!activeId) return;
    setRecheckBusy(true);
    setRecheckError("");
    try {
      await addSnapshot({ id: activeId, text });
      setRecheckOpen(false);
      setFilter("all");
    } catch (e) {
      setRecheckError(cleanError(e));
    } finally {
      setRecheckBusy(false);
    }
  }

  async function handleAddReport(ev) {
    ev.preventDefault();
    const note = reportDraft.note.trim();
    if (!note) { setReportError("Write a short note about the trap."); return; }
    setReportBusy(true);
    setReportError("");
    try {
      await addReport({
        documentId: activeId || undefined,
        category: reportDraft.category,
        note,
        alias: reportDraft.alias.trim() || undefined,
      });
      setReportDraft((d) => ({ ...d, note: "", alias: "" }));
    } catch (e) {
      setReportError(cleanError(e));
    } finally {
      setReportBusy(false);
    }
  }

  async function handleConfirm(id) {
    try { await confirmReport({ id }); } catch { /* ignore */ }
  }

  async function handleReset() {
    try {
      await resetDemo();
      setSelectedId(null);
      setFilter("all");
      try { window.history.replaceState(null, "", window.location.pathname); } catch { /* ignore */ }
    } catch { /* ignore */ }
  }

  const categories = (detail && detail.snapshot.analysis.categories) || FALLBACK_CATEGORIES;
  const severities = (detail && detail.snapshot.analysis.severities) || {};
  const catKeys = Object.keys(categories);
  const reportCategory = catKeys.includes(reportDraft.category) ? reportDraft.category : catKeys[0];

  const findingsSum = useMemo(
    () => (docs ? docs.reduce((sum, d) => sum + Number(d.counts?.total || 0), 0) : 0),
    [docs],
  );

  // ---- detail pieces ----
  let detailMain = null;
  if (!docs) {
    detailMain = <section className="panel"><p className="spinner-note">Connecting to Convex…</p></section>;
  } else if (!activeId || !detail) {
    detailMain = (
      <section className="panel">
        <p className="spinner-note">{docs.length === 0 ? "Loading the three sample documents…" : "Select a document on the left, or check a new one."}</p>
      </section>
    );
  } else {
    const a = detail.snapshot.analysis;
    const dl = a.deadline || {};
    const score = Math.max(0, Math.min(100, Number(a.riskScore) || 0));
    const findings = a.findings || [];
    const counts = a.counts || {};
    const diff = detail.diff || { available: false };
    const shown = filter === "all" ? findings : findings.filter((f) => f.severity === filter);
    const filterDefs = [["all", "All", findings.length], ["critical", "Critical", counts.critical || 0], ["high", "High", counts.high || 0], ["medium", "Medium", counts.medium || 0], ["low", "Low", counts.low || 0]];

    let changesPanel;
    if (!diff.available) {
      changesPanel = (
        <section className="panel" id="changes-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">What changed since last check</h2>
              <p className="panel-sub">First check for this document. Take another snapshot later and every quiet edit shows up here, word for word.</p>
            </div>
          </div>
          <p className="diff-note">No earlier snapshot to compare with yet.</p>
        </section>
      );
    } else {
      const changes = (diff.changes || []).filter((c) => c.kind !== "score");
      const delta = Number(diff.scoreDelta) || 0;
      const deltaClass = delta > 0 ? "up" : delta < 0 ? "down" : "";
      const t = diff.text || { blocks: [] };
      const bits = [];
      if (t.changedBlocks) bits.push(`${t.changedBlocks} paragraph${t.changedBlocks === 1 ? "" : "s"} edited`);
      if (t.addedBlocks) bits.push(`${t.addedBlocks} added`);
      if (t.removedBlocks) bits.push(`${t.removedBlocks} removed`);
      if (t.wordChanges) bits.push(`${t.wordChanges} words changed`);
      changesPanel = (
        <section className="panel" id="changes-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">What changed since {fmtShort(diff.from.fetchedAt)} <small>{bits.join(" · ")}</small></h2>
              <p className="panel-sub">Tracked changes between the previous snapshot and the one checked {fmtKst(detail.snapshot.fetchedAt)}.</p>
            </div>
            <span className={`delta-badge ${deltaClass}`}>{delta > 0 ? "+" : ""}{delta} risk</span>
          </div>
          {changes.length ? <div className="change-chips">{changes.map((c, i) => <ChangeChip key={i} c={c} />)}</div> : null}
          {t.blocks && t.blocks.length
            ? <div className="diff-blocks">{t.blocks.map((b, i) => <DiffBlock key={i} block={b} />)}</div>
            : <p className="diff-note">The text is identical to the previous snapshot.</p>}
        </section>
      );
    }

    const draft = a.draft;
    detailMain = (
      <>
        <div className="doc-head">
          <div>
            <div className="eyebrow">Watched document · {detail.snapshotCount} check{detail.snapshotCount === 1 ? "" : "s"} · last checked {fmtKst(detail.snapshot.fetchedAt)}</div>
            <h1 className="doc-title">{detail.document.title}</h1>
            <div className="doc-source">
              {detail.document.url
                ? <a href={detail.document.url} target="_blank" rel="noopener noreferrer">{detail.document.url}</a>
                : <span>{detail.document.source || "Pasted text"}</span>}
              <span>Engine v{a.engine?.version || ""} · no LLM</span>
            </div>
          </div>
          <div className="doc-actions">
            <button className="btn ghost" type="button" onClick={openRecheck}>Re-check this document</button>
          </div>
        </div>

        <div className="verdict-grid">
          <div className="vcard risk-card">
            <span className="vcard-label">Risk score</span>
            <div className="risk-line"><span className="risk-number">{score}</span><span className="risk-of">/ 100</span></div>
            <div className="risk-bar" role="img" aria-label={`Risk score ${score} out of 100`}>
              <span className={`risk-fill v-${a.verdict}`} style={{ width: `${score}%` }}></span>
            </div>
            <span className={`verdict-badge v-${a.verdict}`}>{a.verdictLabel}</span>
            <p className="verdict-line">{a.verdictLine}</p>
          </div>

          <div className="vcard deadline-card">
            <span className="vcard-label">Deadline{dl.conflict ? " · conflicting" : ""}</span>
            {dl.found && dl.primary ? (
              <>
                <div className="deadline-main">{dl.primary.label}</div>
                {dl.primary.kst ? <div className="deadline-kst">= {dl.primary.kst}</div> : null}
                <span className={`days-left${typeof dl.primary.daysLeft === "number" && dl.primary.daysLeft <= 7 ? " urgent" : ""}`}>{daysLeftLabel(dl.primary.daysLeft)}</span>
                <p className={`deadline-note${dl.conflict ? " warn" : ""}`}>{dl.note}</p>
              </>
            ) : (
              <>
                <div className="deadline-main">Not found</div>
                <p className="deadline-note warn">No date-bearing deadline sentence was found.</p>
              </>
            )}
          </div>

          <div className="vcard ai-card">
            <span className="vcard-label">AI policy</span>
            <div className="ai-status">{a.ai?.label || "Not stated"}</div>
            {a.ai?.quote
              ? <p className="ai-quote">{a.ai.quote}</p>
              : <p className="deadline-note">The rules never mention AI tools.</p>}
          </div>
        </div>

        {changesPanel}

        <section className="panel" id="findings-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Findings <small>{findings.length} trap{findings.length === 1 ? "" : "s"} in this document</small></h2>
              <p className="panel-sub">Every finding quotes the sentence it came from, so you can check it yourself.</p>
            </div>
            <div className="filter-row" role="group" aria-label="Filter findings by severity">
              {filterDefs.map(([key, label, n]) => (
                <button key={key} type="button" className={`filter-chip${filter === key ? " on" : ""}`} onClick={() => setFilter(key)}>
                  {label} {n}
                </button>
              ))}
            </div>
          </div>
          <div className="findings">
            {shown.length
              ? shown.map((f) => <FindingCard key={f.id} f={f} categories={categories} severities={severities} />)
              : <p className="empty-note">No findings at this severity level.</p>}
          </div>
        </section>

        <section className="panel" id="positives-panel">
          <div className="panel-head"><div><h2 className="panel-title">Green flags</h2></div></div>
          {(a.positives || []).length
            ? (
              <div className="positives">
                {a.positives.map((p) => <span key={p.id} className="pos-chip" title={p.quote || ""}>{p.label}</span>)}
              </div>
            )
            : <p className="pos-empty">No green flags found in this text.</p>}
        </section>

        {draft ? (
          <section className="panel" id="draft-panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Inquiry email draft</h2>
                <p className="panel-sub">Built from the "ask the organiser" questions above. Get the answers in writing before you build.</p>
              </div>
            </div>
            <p className="draft-subject">Subject: {draft.subject}</p>
            <pre className="draft-body" id="draft-body">{draft.body}</pre>
            <div className="draft-actions">
              <CopyButton className="btn primary" label="Copy email" copiedLabel="Copied ✓" text={`Subject: ${draft.subject}\n\n${draft.body}`} />
              <CopyButton className="btn ghost" label="Copy questions only" copiedLabel="Copied ✓" text={findings.map((f) => `- ${f.question}`).join("\n")} />
            </div>
          </section>
        ) : null}
      </>
    );
  }

  // ---- community ----
  const sortedReports = useMemo(() => {
    const list = (reports || []).slice();
    list.sort((a, b) => {
      const ca = activeId && a.documentId === activeId ? 0 : 1;
      const cb = activeId && b.documentId === activeId ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
    return list;
  }, [reports, activeId]);

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <svg className="logo" width="34" height="34" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#f5f0e6" />
            <rect x="5" y="8" width="9" height="4" rx="2" fill="#c01f1f" />
            <rect x="16" y="8" width="11" height="4" rx="2" fill="#1f7a4d" />
            <rect x="5" y="14" width="22" height="4" rx="2" fill="#151b26" />
            <rect x="5" y="20" width="13" height="4" rx="2" fill="#151b26" />
          </svg>
          <div className="brand-text">
            <span className="brand-name">ClauseDiff</span>
            <span className="brand-tag">Read the fine print before you build.</span>
          </div>
        </div>
        <div className="top-right">
          <span className={`pill ${docs ? "live" : ""}`}>
            <span className="dot" aria-hidden="true" />
            <span>{docs ? "Convex · live" : "Connecting…"}</span>
          </span>
          <span className="top-stats">
            {docs ? `${docs.length} docs · ${findingsSum} findings · ${(reports || []).length} reports · 18 rules` : ""}
          </span>
          <button className="btn ghost-light" type="button" onClick={handleReset} title="Restore the three bundled sample documents">Reset demo</button>
        </div>
      </header>

      <main className="layout">
        <aside className="sidebar" aria-label="Watched documents">
          <div className="side-head">
            <h2>Watched documents</h2>
            <span className="count">{docs ? docs.length : 0}</span>
          </div>
          <ul className="doc-list" id="doc-list">
            {(docs || []).map((d) => {
              const dld = d.deadline || {};
              return (
                <li key={d.id}>
                  <button className={`doc-item${d.id === activeId ? " active" : ""}`} type="button" onClick={() => selectDoc(d.id)}>
                    <div className="doc-item-top">
                      <span className="doc-item-title">{d.title}</span>
                      <span className={`verdict-chip v-${d.verdict}`}>{d.verdictLabel}</span>
                    </div>
                    <div className="doc-item-meta">
                      <span className="risk-num">{Number(d.riskScore) || 0}/100</span>
                      <span>{d.snapshotCount} check{d.snapshotCount === 1 ? "" : "s"}</span>
                      <span>{fmtShort(d.lastCheckedAt)}</span>
                    </div>
                    <div className="doc-item-deadline">
                      {dld.found ? (
                        <>
                          {dld.conflict ? <span className="deadline-warn">⚠ 2 deadlines</span> : <span aria-hidden="true">⏳</span>}
                          <span>{dld.label || ""}</span>
                          <span>· {daysLeftLabel(dld.daysLeft)}</span>
                        </>
                      ) : (
                        <span className="deadline-warn">No deadline found</span>
                      )}
                    </div>
                    {d.changedSincePrev ? (
                      <span className="changed-badge">▲ Changed since {fmtShort(d.changedSinceAt || d.lastCheckedAt)}{d.scoreDelta > 0 ? ` · +${d.scoreDelta}` : ""}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <button className="btn primary block" type="button" onClick={openScan}>+ Check a new document</button>
          <p className="side-note">Paste contest rules, grant calls or event terms. ClauseDiff flags the traps and diffs every quiet edit the organiser makes.</p>
        </aside>

        <section className="detail" id="detail" aria-live="polite">
          <div id="detail-main">{detailMain}</div>

          <div id="community">
            <section className="panel" id="community-panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Community trap reports <small>{sortedReports.length} report{sortedReports.length === 1 ? "" : "s"}</small></h2>
                  <p className="panel-sub">Short warnings from other entrants. Confirm a report if you hit the same clause.</p>
                </div>
                <span className="live-dot">Live</span>
              </div>
              {sortedReports.length ? (
                <div className="report-list">
                  {sortedReports.map((r) => (
                    <article key={r.id} className={`report${r.documentId && r.documentId === activeId ? " current" : ""}`}>
                      <div className="report-top">
                        <span className="report-cat">{(categories[r.category] && categories[r.category].label) || r.category}</span>
                        {r.documentTitle ? (
                          <button className="report-doc" type="button" onClick={() => selectDoc(r.documentId)}>{r.documentTitle}</button>
                        ) : <span>General</span>}
                        <span className="report-time">{fmtAgo(r.createdAt)}</span>
                      </div>
                      <p className="report-note">{r.note}</p>
                      <div className="report-bottom">
                        <span className="report-alias">by {r.alias || "Anonymous"}</span>
                        <button className="confirm-btn" type="button" onClick={() => handleConfirm(r.id)}>
                          ✓ Confirm · <span className="confirm-count">{Number(r.confirmCount) || 0}</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : <p className="empty-note">No trap reports yet. Be the first to warn others.</p>}

              <form className="report-form" id="report-form" onSubmit={handleAddReport} noValidate>
                <h3>Add a trap report</h3>
                <div className="form-row">
                  <label className="field"><span className="flabel">Category</span>
                    <select value={reportCategory} onChange={(e) => setReportDraft((d) => ({ ...d, category: e.target.value }))}>
                      {catKeys.map((k) => <option key={k} value={k}>{categories[k].label}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span className="flabel">What did you find? <span className="opt">for: {detail ? detail.document.title : "General (no document)"}</span></span>
                    <textarea
                      value={reportDraft.note}
                      onChange={(e) => setReportDraft((d) => ({ ...d, note: e.target.value }))}
                      rows={2}
                      maxLength={280}
                      placeholder="e.g. The rules page and the listing page show different deadlines."
                    />
                  </label>
                </div>
                <div className="form-row">
                  <label className="field"><span className="flabel">Alias <span className="opt">optional</span></span>
                    <input
                      type="text"
                      value={reportDraft.alias}
                      onChange={(e) => setReportDraft((d) => ({ ...d, alias: e.target.value }))}
                      maxLength={24}
                      placeholder="Anonymous"
                      autoComplete="off"
                    />
                  </label>
                  <div className="field field-actions">
                    <span className={`counter${reportDraft.note.length > 280 ? " over" : ""}`}>{reportDraft.note.length}/280</span>
                    <button className="btn primary" type="submit" disabled={reportBusy}>{reportBusy ? "Posting…" : "Post report"}</button>
                    {reportError ? <p className="form-error">{reportError}</p> : null}
                  </div>
                </div>
              </form>
            </section>
          </div>
        </section>
      </main>

      <footer className="foot">
        <span>ClauseDiff ... deterministic rulebook, no LLM at runtime</span>
        <span className="foot-sep">...</span>
        <span>built for Build Break with Convex + Firecrawl</span>
      </footer>

      <ScanDialog open={scanOpen} onClose={() => setScanOpen(false)} onAnalyzeText={handleAnalyzeText} onScanUrl={handleScanUrl} busy={scanBusy} error={scanError} />
      <RecheckDialog open={recheckOpen} onClose={() => setRecheckOpen(false)} detail={detail} onSubmit={handleAddSnapshot} busy={recheckBusy} error={recheckError} />
    </>
  );
}
