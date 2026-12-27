/* ClauseDiff local frontend. Vanilla JS, no build step, no external resources. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC_MAP[c]);

  const state = {
    docs: [], reports: [], stats: {}, categories: {}, severities: {},
    selectedId: null, detail: null, filter: 'all', samples: null,
    conn: 'connecting', refreshTimer: null, reportDraft: { note: '', alias: '', category: '' },
  };

  // ---------- formatting ----------
  const KST_FMT = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const KST_DATE_FMT = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul', day: 'numeric', month: 'short', year: 'numeric',
  });

  function fmtKst(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return KST_FMT.format(d) + ' KST';
  }
  function fmtShort(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return KST_DATE_FMT.format(d);
  }
  function fmtAgo(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  function daysLeftLabel(n) {
    if (n === null || n === undefined) return '';
    if (n < 0) return 'deadline passed';
    if (n === 0) return 'due today';
    if (n === 1) return '1 day left';
    return n + ' days left';
  }
  function highlight(raw, match) {
    if (!raw) return '';
    if (!match) return esc(raw);
    const i = raw.toLowerCase().indexOf(String(match).toLowerCase());
    if (i < 0) return esc(raw);
    return esc(raw.slice(0, i)) + '<mark>' + esc(raw.slice(i, i + match.length)) + '</mark>' + esc(raw.slice(i + match.length));
  }

  // ---------- connection pill ----------
  function setConn(kind, text) {
    state.conn = kind;
    const pill = $('#conn-pill');
    const label = $('#conn-text');
    if (!pill || !label) return;
    pill.classList.remove('live', 'offline');
    if (kind === 'live') pill.classList.add('live');
    if (kind === 'offline') pill.classList.add('offline');
    label.textContent = text;
  }

  // ---------- data ----------
  async function getJson(url, opts) {
    const res = await fetch(url, opts);
    let body = null;
    try { body = await res.json(); } catch (_) { body = null; }
    if (!res.ok) {
      const msg = (body && body.error) || ('Request failed (' + res.status + ')');
      throw new Error(msg);
    }
    return body;
  }

  async function loadState() {
    const data = await getJson('/api/state');
    state.docs = data.documents || [];
    state.reports = data.reports || [];
    state.stats = data.stats || {};
    state.categories = data.categories || {};
    state.severities = data.severities || {};
    if (!state.selectedId || !state.docs.some((d) => d.id === state.selectedId)) {
      state.selectedId = state.docs.length ? state.docs[0].id : null;
    }
  }

  async function loadDetail(id) {
    if (!id) { state.detail = null; return; }
    try {
      state.detail = await getJson('/api/documents/' + encodeURIComponent(id));
    } catch (err) {
      state.detail = null;
    }
  }

  async function refreshAll() {
    try {
      await loadState();
      await loadDetail(state.selectedId);
      renderAll();
    } catch (err) {
      setConn('offline', 'Server unreachable');
    }
  }

  function queueRefresh() {
    if (state.refreshTimer) return;
    state.refreshTimer = setTimeout(() => {
      state.refreshTimer = null;
      refreshAll();
    }, 120);
  }

  // ---------- render: top + sidebar ----------
  function renderTop() {
    const s = state.stats || {};
    const statsEl = $('#top-stats');
    if (statsEl) {
      statsEl.textContent = `${s.documents || 0} docs · ${s.findings || 0} findings · ${s.reports || 0} reports · ${s.rules || 0} rules`;
    }
    const countEl = $('#doc-count');
    if (countEl) countEl.textContent = String(state.docs.length);
  }

  function docItemHtml(d) {
    const dl = d.deadline || {};
    let deadlineLine = '<span class="deadline-warn">No deadline found</span>';
    if (dl.found) {
      const warn = dl.conflict ? '<span class="deadline-warn">⚠ 2 deadlines</span>' : '<span aria-hidden="true">⏳</span>';
      deadlineLine = `${warn}<span>${esc(dl.label || '')}</span><span>· ${esc(daysLeftLabel(dl.daysLeft))}</span>`;
    }
    const changed = d.changedSincePrev
      ? `<span class="changed-badge">▲ Changed since ${esc(fmtShort(d.changedSinceAt || d.lastCheckedAt))}${d.scoreDelta > 0 ? ` · +${d.scoreDelta}` : ''}</span>`
      : '';
    return `<li>
      <button class="doc-item${d.id === state.selectedId ? ' active' : ''}" data-doc-id="${esc(d.id)}" type="button">
        <div class="doc-item-top">
          <span class="doc-item-title">${esc(d.title)}</span>
          <span class="verdict-chip v-${esc(d.verdict)}">${esc(d.verdictLabel)}</span>
        </div>
        <div class="doc-item-meta">
          <span class="risk-num">${Number(d.riskScore) || 0}/100</span>
          <span>${d.snapshotCount} check${d.snapshotCount === 1 ? '' : 's'}</span>
          <span>${esc(fmtShort(d.lastCheckedAt))}</span>
        </div>
        <div class="doc-item-deadline">${deadlineLine}</div>
        ${changed}
      </button>
    </li>`;
  }

  function renderDocList() {
    const list = $('#doc-list');
    if (!list) return;
    if (!state.docs.length) {
      list.innerHTML = '<li><p class="empty-note">No documents yet. Check your first one.</p></li>';
      return;
    }
    list.innerHTML = state.docs.map(docItemHtml).join('');
  }

  // ---------- render: detail ----------
  function verdictCardHtml(a) {
    const v = esc(a.verdict || 'clear');
    const score = Math.max(0, Math.min(100, Number(a.riskScore) || 0));
    return `<div class="vcard risk-card">
      <span class="vcard-label">Risk score</span>
      <div class="risk-line"><span class="risk-number">${score}</span><span class="risk-of">/ 100</span></div>
      <div class="risk-bar" role="img" aria-label="Risk score ${score} out of 100"><span class="risk-fill v-${v}" style="width:${score}%"></span></div>
      <span class="verdict-badge v-${v}">${esc(a.verdictLabel || '')}</span>
      <p class="verdict-line">${esc(a.verdictLine || '')}</p>
    </div>`;
  }

  function deadlineCardHtml(a) {
    const dl = a.deadline || {};
    if (!dl.found || !dl.primary) {
      return `<div class="vcard deadline-card">
        <span class="vcard-label">Deadline</span>
        <div class="deadline-main">Not found</div>
        <p class="deadline-note warn">No date-bearing deadline sentence was found.</p>
      </div>`;
    }
    const p = dl.primary;
    const days = p.daysLeft;
    const urgent = typeof days === 'number' && days <= 7;
    return `<div class="vcard deadline-card">
      <span class="vcard-label">Deadline${dl.conflict ? ' · conflicting' : ''}</span>
      <div class="deadline-main">${esc(p.label)}</div>
      ${p.kst ? `<div class="deadline-kst">= ${esc(p.kst)}</div>` : ''}
      <span class="days-left${urgent ? ' urgent' : ''}">${esc(daysLeftLabel(days))}</span>
      <p class="deadline-note${dl.conflict ? ' warn' : ''}">${esc(dl.note || '')}</p>
    </div>`;
  }

  function aiCardHtml(a) {
    const ai = a.ai || {};
    return `<div class="vcard ai-card">
      <span class="vcard-label">AI policy</span>
      <div class="ai-status">${esc(ai.label || 'Not stated')}</div>
      ${ai.quote ? `<p class="ai-quote">${esc(ai.quote)}</p>` : '<p class="deadline-note">The rules never mention AI tools.</p>'}
    </div>`;
  }

  function changeChipHtml(c) {
    const sev = esc(c.severity || 'info');
    let text = '';
    if (c.kind === 'finding_removed') {
      text = '';
    } else if (c.before != null && c.after != null) {
      text = `<span class="c-before">${esc(c.before)}</span><span class="c-arrow">→</span><span class="c-after">${esc(c.after)}</span>`;
    } else if (c.after != null) {
      text = `<span class="c-after">${esc(c.after)}</span>`;
    } else if (c.before != null) {
      text = `<span class="c-before">${esc(c.before)}</span>`;
    }
    return `<span class="change-chip sev-${sev}"><span class="c-label">${esc(c.label)}</span>${text}</span>`;
  }

  function diffBlockHtml(b) {
    const tag = b.op === 'added' ? 'added' : b.op === 'removed' ? 'removed' : 'edited';
    let inner = '';
    for (const seg of b.segments || []) {
      if (seg.op === 'del') inner += `<del>${esc(seg.text.replace(/\s+$/, ''))}</del> `;
      else if (seg.op === 'ins') inner += `<ins>${esc(seg.text.replace(/\s+$/, ''))}</ins> `;
      else inner += esc(seg.text);
    }
    return `<div class="dblock ${esc(b.op)}"><span class="dblock-tag">${tag}</span>${inner.trim()}</div>`;
  }

  function changesPanelHtml(det) {
    const diff = det.diff || {};
    if (!diff.available) {
      return `<section class="panel" id="changes-panel">
        <div class="panel-head">
          <div><h2 class="panel-title">What changed since last check</h2>
          <p class="panel-sub">First check for this document. Take another snapshot later and every quiet edit shows up here, word for word.</p></div>
        </div>
        <p class="diff-note">No earlier snapshot to compare with yet.</p>
      </section>`;
    }
    const from = diff.from || {};
    const changes = (diff.changes || []).filter((c) => c.kind !== 'score');
    const delta = Number(diff.scoreDelta) || 0;
    const deltaClass = delta > 0 ? 'up' : delta < 0 ? 'down' : '';
    const deltaText = (delta > 0 ? '+' : '') + delta;
    const t = diff.text || { blocks: [] };
    const blocks = t.blocks || [];
    const summaryBits = [];
    if (t.changedBlocks) summaryBits.push(`${t.changedBlocks} paragraph${t.changedBlocks === 1 ? '' : 's'} edited`);
    if (t.addedBlocks) summaryBits.push(`${t.addedBlocks} added`);
    if (t.removedBlocks) summaryBits.push(`${t.removedBlocks} removed`);
    if (t.wordChanges) summaryBits.push(`${t.wordChanges} words changed`);
    const body = blocks.length
      ? `<div class="diff-blocks">${blocks.map(diffBlockHtml).join('')}</div>`
      : `<p class="diff-note">The text is identical to the previous snapshot.</p>`;
    return `<section class="panel" id="changes-panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">What changed since ${esc(fmtShort(from.fetchedAt))} <small>${esc(summaryBits.join(' · '))}</small></h2>
          <p class="panel-sub">Tracked changes between the previous snapshot and the one checked ${esc(fmtKst(det.snapshot.fetchedAt))}.</p>
        </div>
        <span class="delta-badge ${deltaClass}">${deltaText} risk</span>
      </div>
      ${changes.length ? `<div class="change-chips">${changes.map(changeChipHtml).join('')}</div>` : ''}
      ${body}
    </section>`;
  }

  function findingHtml(f) {
    const catLabel = (state.categories[f.category] && state.categories[f.category].label) || f.category;
    const sevLabel = (state.severities[f.severity] && state.severities[f.severity].label) || f.severity;
    return `<article class="finding sev-${esc(f.severity)}" data-finding-id="${esc(f.id)}">
      <div class="finding-top">
        <span class="sev-label">${esc(sevLabel)}</span>
        <span class="cat-tag">${esc(catLabel)}</span>
        <span class="weight">${Number(f.weight) > 0 ? '+' + Number(f.weight) + ' pts' : 'info'}</span>
      </div>
      <h3 class="finding-title">${esc(f.title)}</h3>
      ${f.quote ? `<p class="quote"><span class="qmark">RULES SAY</span>${highlight(f.quote, f.match)}</p>` : ''}
      <p class="why">${esc(f.why)}</p>
      <div class="ask">
        <div class="ask-body">
          <span class="ask-label">Ask the organiser</span>
          <p class="ask-q">${esc(f.question)}</p>
        </div>
        <button class="mini-btn" type="button" data-action="copy-q" data-q="${esc(f.question)}">Copy</button>
      </div>
    </article>`;
  }

  function findingsPanelHtml(a) {
    const findings = a.findings || [];
    const c = a.counts || {};
    const sevs = ['all', 'critical', 'high', 'medium', 'low'];
    const counts = { all: findings.length, critical: c.critical || 0, high: c.high || 0, medium: c.medium || 0, low: c.low || 0 };
    const chips = sevs.map((s) => {
      const label = s === 'all' ? 'All' : ((state.severities[s] && state.severities[s].label) || s);
      return `<button class="filter-chip${state.filter === s ? ' on' : ''}" type="button" data-sev="${s}">${esc(label)} ${counts[s]}</button>`;
    }).join('');
    const shown = state.filter === 'all' ? findings : findings.filter((f) => f.severity === state.filter);
    const list = shown.length
      ? shown.map(findingHtml).join('')
      : '<p class="empty-note">No findings at this severity level.</p>';
    return `<section class="panel" id="findings-panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">Findings <small>${findings.length} trap${findings.length === 1 ? '' : 's'} in this document</small></h2>
          <p class="panel-sub">Every finding quotes the sentence it came from, so you can check it yourself.</p>
        </div>
        <div class="filter-row" role="group" aria-label="Filter findings by severity">${chips}</div>
      </div>
      <div class="findings">${list}</div>
    </section>`;
  }

  function positivesPanelHtml(a) {
    const pos = a.positives || [];
    const body = pos.length
      ? `<div class="positives">${pos.map((p) => `<span class="pos-chip" title="${esc(p.quote || '')}">${esc(p.label)}</span>`).join('')}</div>`
      : '<p class="pos-empty">No green flags found in this text.</p>';
    return `<section class="panel" id="positives-panel">
      <div class="panel-head"><div><h2 class="panel-title">Green flags</h2></div></div>
      ${body}
    </section>`;
  }

  function draftPanelHtml(a) {
    if (!a.draft) return '';
    const subject = a.draft.subject || '';
    const body = a.draft.body || '';
    return `<section class="panel" id="draft-panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">Inquiry email draft</h2>
          <p class="panel-sub">Built from the "ask the organiser" questions above. Get the answers in writing before you build.</p>
        </div>
      </div>
      <p class="draft-subject">Subject: ${esc(subject)}</p>
      <pre class="draft-body" id="draft-body">${esc(body)}</pre>
      <div class="draft-actions">
        <button class="btn primary" type="button" data-action="copy-draft" data-subject="${esc(subject)}">Copy email</button>
        <button class="btn ghost" type="button" data-action="copy-questions">Copy questions only</button>
      </div>
    </section>`;
  }

  function detailHeadHtml(det) {
    const doc = det.document;
    const a = det.snapshot.analysis;
    const src = doc.url
      ? `<a href="${esc(doc.url)}" target="_blank" rel="noopener noreferrer">${esc(doc.url)}</a>`
      : `<span>${esc(doc.source || 'Pasted text')}</span>`;
    return `<div class="doc-head">
      <div>
        <div class="eyebrow">Watched document · ${det.snapshotCount} check${det.snapshotCount === 1 ? '' : 's'} · last checked ${esc(fmtKst(det.snapshot.fetchedAt))}</div>
        <h1 class="doc-title">${esc(doc.title)}</h1>
        <div class="doc-source"><span>${src}</span><span>Engine v${esc((a.engine && a.engine.version) || '')} · no LLM</span></div>
      </div>
      <div class="doc-actions">
        <button class="btn ghost" type="button" data-action="recheck-open">Re-check this document</button>
      </div>
    </div>`;
  }

  function renderDetail() {
    const main = $('#detail-main');
    if (!main) return;
    const det = state.detail;
    if (!det) {
      main.innerHTML = `<section class="panel"><p class="empty-note">Select a document on the left, or check a new one.</p></section>`;
      return;
    }
    const a = det.snapshot.analysis;
    main.innerHTML = [
      detailHeadHtml(det),
      `<div class="verdict-grid">${verdictCardHtml(a)}${deadlineCardHtml(a)}${aiCardHtml(a)}</div>`,
      changesPanelHtml(det),
      findingsPanelHtml(a),
      positivesPanelHtml(a),
      draftPanelHtml(a),
    ].join('');
  }

  // ---------- render: community ----------
  function reportHtml(r) {
    const cat = (state.categories[r.category] && state.categories[r.category].label) || r.category;
    const current = state.detail && state.detail.document && r.documentId === state.detail.document.id;
    const docBtn = r.documentTitle
      ? `<button class="report-doc" type="button" data-doc-id="${esc(r.documentId)}">${esc(r.documentTitle)}</button>`
      : '<span>General</span>';
    return `<article class="report${current ? ' current' : ''}" data-report-id="${esc(r.id)}">
      <div class="report-top">
        <span class="report-cat">${esc(cat)}</span>
        ${docBtn}
        <span class="report-time">${esc(fmtAgo(r.createdAt))}</span>
      </div>
      <p class="report-note">${esc(r.note)}</p>
      <div class="report-bottom">
        <span class="report-alias">by ${esc(r.alias || 'Anonymous')}</span>
        <button class="confirm-btn" type="button" data-action="confirm-report" data-report-id="${esc(r.id)}">✓ Confirm · <span class="confirm-count">${Number(r.confirmCount) || 0}</span></button>
      </div>
    </article>`;
  }

  function renderCommunity() {
    const host = $('#community');
    if (!host) return;
    // preserve the draft in the inline form across re-renders
    const noteEl = $('#report-note');
    const aliasEl = $('#report-alias');
    const catEl = $('#report-cat');
    if (noteEl) state.reportDraft.note = noteEl.value;
    if (aliasEl) state.reportDraft.alias = aliasEl.value;
    if (catEl) state.reportDraft.category = catEl.value;

    const curId = state.detail && state.detail.document ? state.detail.document.id : null;
    const reports = state.reports.slice().sort((a, b) => {
      const ca = a.documentId === curId ? 0 : 1;
      const cb = b.documentId === curId ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
    const list = reports.length
      ? `<div class="report-list">${reports.map(reportHtml).join('')}</div>`
      : '<p class="empty-note">No trap reports yet. Be the first to warn others.</p>';

    const cats = Object.keys(state.categories);
    if (!state.reportDraft.category && cats.length) state.reportDraft.category = cats[0];
    const options = cats.map((k) => `<option value="${esc(k)}"${state.reportDraft.category === k ? ' selected' : ''}>${esc(state.categories[k].label)}</option>`).join('');
    const targetTitle = state.detail && state.detail.document ? state.detail.document.title : 'General (no document)';
    const noteVal = esc(state.reportDraft.note || '');

    host.innerHTML = `<section class="panel" id="community-panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">Community trap reports <small>${reports.length} report${reports.length === 1 ? '' : 's'}</small></h2>
          <p class="panel-sub">Short warnings from other entrants. Confirm a report if you hit the same clause.</p>
        </div>
        <span class="live-dot">Live</span>
      </div>
      ${list}
      <form class="report-form" id="report-form" novalidate>
        <h3>Add a trap report</h3>
        <div class="form-row">
          <label class="field"><span class="flabel">Category</span>
            <select id="report-cat" name="category">${options}</select>
          </label>
          <label class="field"><span class="flabel">What did you find? <span class="opt">for: ${esc(targetTitle)}</span></span>
            <textarea id="report-note" name="note" rows="2" maxlength="280" placeholder="e.g. The rules page and the listing page show different deadlines.">${noteVal}</textarea>
          </label>
        </div>
        <div class="form-row">
          <label class="field"><span class="flabel">Alias <span class="opt">optional</span></span>
            <input id="report-alias" name="alias" type="text" maxlength="24" placeholder="Anonymous" value="${esc(state.reportDraft.alias || '')}" autocomplete="off">
          </label>
          <div class="field field-actions">
            <span class="counter" id="report-count">${(state.reportDraft.note || '').length}/280</span>
            <button class="btn primary" type="submit" id="report-submit">Post report</button>
            <p class="form-error" id="report-error" hidden></p>
          </div>
        </div>
      </form>
    </section>`;
  }

  function renderAll() {
    renderTop();
    renderDocList();
    renderDetail();
    renderCommunity();
    document.body.dataset.ready = '1';
  }

  // ---------- actions ----------
  let toastTimer = null;
  function flashButton(btn, text) {
    if (!btn) return;
    const original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    btn.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { btn.textContent = original; }, 1300);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }

  async function selectDoc(id) {
    if (!id || id === state.selectedId) return;
    state.selectedId = id;
    state.filter = 'all';
    try { history.replaceState(null, '', '?doc=' + encodeURIComponent(id)); } catch (_) { /* ignore */ }
    await loadDetail(id);
    renderAll();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  async function openScanDialog() {
    const dlg = $('#scan-dialog');
    const err = $('#scan-error');
    err.hidden = true;
    if (!state.samples) {
      try {
        const data = await getJson('/api/samples');
        state.samples = data.samples || [];
      } catch (_) { state.samples = []; }
    }
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  }

  async function openRecheckDialog() {
    const det = state.detail;
    if (!det) return;
    const dlg = $('#recheck-dialog');
    $('#recheck-error').hidden = true;
    $('#recheck-text').value = '';
    $('#recheck-target').textContent = `${det.document.title} — currently ${det.snapshotCount} snapshot${det.snapshotCount === 1 ? '' : 's'}, last checked ${fmtKst(det.snapshot.fetchedAt)}`;
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  }

  function closeDialog(id) {
    const dlg = $(id);
    if (!dlg) return;
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
  }

  function bindEvents() {
    document.addEventListener('click', async (ev) => {
      const sampleBtn = ev.target.closest('[data-sample]');
      if (sampleBtn) {
        const key = sampleBtn.dataset.sample;
        const s = (state.samples || []).find((x) => x.key === key);
        if (s) {
          $('#scan-title').value = s.title;
          $('#scan-url').value = s.url || '';
          $('#scan-text').value = s.text;
          $('#scan-error').hidden = true;
          $('#scan-text').focus();
        }
        return;
      }
      const sevBtn = ev.target.closest('[data-sev]');
      if (sevBtn) {
        state.filter = sevBtn.dataset.sev;
        renderDetail();
        return;
      }
      const docBtn = ev.target.closest('[data-doc-id]');
      if (docBtn && !docBtn.dataset.action) {
        await selectDoc(docBtn.dataset.docId);
        return;
      }
      const actBtn = ev.target.closest('[data-action]');
      if (!actBtn) return;
      const action = actBtn.dataset.action;
      if (action === 'copy-q') {
        if (await copyText(actBtn.dataset.q || '')) flashButton(actBtn, 'Copied ✓');
      } else if (action === 'copy-draft') {
        const bodyEl = $('#draft-body');
        const text = 'Subject: ' + (actBtn.dataset.subject || '') + '\n\n' + (bodyEl ? bodyEl.textContent : '');
        if (await copyText(text)) flashButton(actBtn, 'Copied ✓');
      } else if (action === 'copy-questions') {
        const qs = $$('#findings-panel .ask-q').map((el) => '- ' + el.textContent.trim()).join('\n');
        if (await copyText(qs)) flashButton(actBtn, 'Copied ✓');
      } else if (action === 'recheck-open') {
        await openRecheckDialog();
      } else if (action === 'confirm-report') {
        const id = actBtn.dataset.reportId;
        try {
          const res = await getJson('/api/reports/' + encodeURIComponent(id) + '/confirm', { method: 'POST' });
          const r = res.report;
          const idx = state.reports.findIndex((x) => x.id === id);
          if (idx >= 0 && r) state.reports[idx] = r;
          renderCommunity();
          renderTop();
        } catch (_) { /* ignore */ }
      }
    });

    $('#scan-open').addEventListener('click', openScanDialog);
    $('#scan-close').addEventListener('click', () => closeDialog('#scan-dialog'));
    $('#scan-cancel').addEventListener('click', () => closeDialog('#scan-dialog'));
    $('#recheck-close').addEventListener('click', () => closeDialog('#recheck-dialog'));
    $('#recheck-cancel').addEventListener('click', () => closeDialog('#recheck-dialog'));

    $('#scan-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('#scan-error');
      const submit = $('#scan-submit');
      const title = $('#scan-title').value.trim() || 'Untitled document';
      const text = $('#scan-text').value.trim();
      const url = $('#scan-url').value.trim();
      if (!text) {
        err.textContent = 'Paste the rules text first, or pick a sample below.';
        err.hidden = false;
        $('#scan-text').focus();
        return;
      }
      err.hidden = true;
      submit.disabled = true;
      submit.textContent = 'Analyzing…';
      try {
        const det = await getJson('/api/documents', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, text, url, source: 'Pasted rules text' }),
        });
        state.selectedId = det.document.id;
        state.detail = det;
        state.filter = 'all';
        closeDialog('#scan-dialog');
        $('#scan-form').reset();
        try { history.replaceState(null, '', '?doc=' + encodeURIComponent(det.document.id)); } catch (_) { /* ignore */ }
        await refreshAll();
        window.scrollTo({ top: 0, behavior: 'auto' });
      } catch (e) {
        err.textContent = e.message || 'Could not analyze that text.';
        err.hidden = false;
      } finally {
        submit.disabled = false;
        submit.textContent = 'Analyze document';
      }
    });

    $('#recheck-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = $('#recheck-error');
      const submit = $('#recheck-submit');
      const text = $('#recheck-text').value.trim();
      if (!text) {
        err.textContent = 'Paste the latest version of the rules first.';
        err.hidden = false;
        return;
      }
      if (!state.selectedId) return;
      err.hidden = true;
      submit.disabled = true;
      submit.textContent = 'Diffing…';
      try {
        const det = await getJson('/api/documents/' + encodeURIComponent(state.selectedId) + '/snapshots', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        state.detail = det;
        closeDialog('#recheck-dialog');
        await refreshAll();
        const panel = $('#changes-panel');
        if (panel && panel.scrollIntoView) panel.scrollIntoView({ block: 'start', behavior: 'auto' });
      } catch (e) {
        err.textContent = e.message || 'Could not save that snapshot.';
        err.hidden = false;
      } finally {
        submit.disabled = false;
        submit.textContent = 'Save snapshot and diff';
      }
    });

    // delegated submit for the community report form (re-rendered often)
    document.addEventListener('submit', async (ev) => {
      const form = ev.target;
      if (!form || form.id !== 'report-form') return;
      ev.preventDefault();
      const err = $('#report-error');
      const note = $('#report-note').value.trim();
      const alias = $('#report-alias').value.trim();
      const category = $('#report-cat').value;
      if (!note) {
        err.textContent = 'Write a short note about the trap.';
        err.hidden = false;
        $('#report-note').focus();
        return;
      }
      const btn = $('#report-submit');
      btn.disabled = true;
      btn.textContent = 'Posting…';
      try {
        const payload = { category, note, alias: alias || undefined };
        if (state.detail && state.detail.document) payload.documentId = state.detail.document.id;
        const res = await getJson('/api/reports', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        });
        state.reportDraft = { note: '', alias: '', category };
        await loadState();
        state.reports = state.reports.map((r) => (r.id === res.report.id ? res.report : r));
        renderCommunity();
        renderTop();
        const fresh = document.querySelector(`[data-report-id="${res.report.id}"]`);
        if (fresh && fresh.scrollIntoView) fresh.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      } catch (e) {
        err.textContent = e.message || 'Could not post that report.';
        err.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Post report';
      }
    });

    document.addEventListener('input', (ev) => {
      if (ev.target && ev.target.id === 'report-note') {
        const counter = $('#report-count');
        const len = ev.target.value.length;
        if (counter) {
          counter.textContent = len + '/280';
          counter.classList.toggle('over', len > 280);
        }
      }
    });

    $('#reset-btn').addEventListener('click', async () => {
      const btn = $('#reset-btn');
      btn.disabled = true;
      try {
        await getJson('/api/reset', { method: 'POST' });
        state.selectedId = null;
        await refreshAll();
        try { history.replaceState(null, '', location.pathname); } catch (_) { /* ignore */ }
      } catch (_) { /* ignore */ }
      btn.disabled = false;
    });

    // close dialogs on backdrop click
    for (const id of ['#scan-dialog', '#recheck-dialog']) {
      const dlg = $(id);
      if (!dlg) continue;
      dlg.addEventListener('click', (ev) => { if (ev.target === dlg) closeDialog(id); });
    }
  }

  // ---------- realtime ----------
  let pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => { if (!document.hidden) refreshAll(); }, 4000);
  }

  function connectStream() {
    if (typeof window.EventSource !== 'function') {
      setConn('offline', 'Polling mode');
      startPolling();
      return;
    }
    let es;
    try { es = new EventSource('/api/stream'); } catch (_) {
      setConn('offline', 'Polling mode');
      startPolling();
      return;
    }
    es.onopen = () => setConn('live', 'Local engine · live');
    es.addEventListener('hello', () => setConn('live', 'Local engine · live'));
    es.addEventListener('change', () => queueRefresh());
    es.onerror = () => setConn('connecting', 'Reconnecting…');
  }

  // ---------- boot ----------
  async function boot() {
    bindEvents();
    const wanted = new URLSearchParams(location.search).get('doc');
    try {
      await loadState();
      if (wanted && state.docs.some((d) => d.id === wanted)) state.selectedId = wanted;
      await loadDetail(state.selectedId);
      renderAll();
      setConn('connecting', 'Connecting…');
      connectStream();
    } catch (err) {
      setConn('offline', 'Server unreachable');
      const main = $('#detail-main');
      if (main) main.innerHTML = '<section class="panel"><p class="empty-note">Could not reach the ClauseDiff server. Start it with <code>python3 app.py</code> and reload.</p></section>';
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
