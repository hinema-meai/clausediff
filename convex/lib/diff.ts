// Snapshot diffing: structural changes + paragraph/word diff.
// TypeScript mirror of app/clausediff/diffing.py. Pure functions, deterministic.

import type { DiffBlock, DiffChange, SnapshotDiff } from "./types";

const TOKEN_RE = /\S+\s*/g;
const MAX_CELLS = 120000;

type Seg = { op: "same" | "del" | "ins"; text: string };

function push(segs: Seg[], op: Seg["op"], text: string): void {
  if (!text) return;
  if (segs.length && segs[segs.length - 1].op === op) segs[segs.length - 1].text += text;
  else segs.push({ op, text });
}

export function wordSegments(oldText: string, newText: string): Seg[] {
  const ta = oldText.match(TOKEN_RE) ?? [];
  const tb = newText.match(TOKEN_RE) ?? [];
  const n = ta.length;
  const m = tb.length;
  if (n * m > MAX_CELLS) {
    const segs: Seg[] = [];
    push(segs, "del", oldText);
    push(segs, "ins", newText);
    return segs;
  }
  const la = ta.map((t) => t.toLowerCase());
  const lb = tb.map((t) => t.toLowerCase());
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (la[i] === lb[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const segs: Seg[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (la[i] === lb[j]) { push(segs, "same", ta[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push(segs, "del", ta[i]); i++; }
    else { push(segs, "ins", tb[j]); j++; }
  }
  while (i < n) { push(segs, "del", ta[i]); i++; }
  while (j < m) { push(segs, "ins", tb[j]); j++; }
  return segs;
}

export function paragraphs(text: string): string[] {
  const out: string[] = [];
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line) out.push(line);
  }
  return out;
}

type LineOp = { op: "same" | "del" | "ins"; oldLine: string; newLine: string };

function lineOps(a: string[], b: string[]): LineOp[] {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) {
    return [
      ...a.map((x) => ({ op: "del" as const, oldLine: x, newLine: "" })),
      ...b.map((y) => ({ op: "ins" as const, oldLine: "", newLine: y })),
    ];
  }
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: LineOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ op: "same", oldLine: a[i], newLine: b[j] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ op: "del", oldLine: a[i], newLine: "" }); i++; }
    else { ops.push({ op: "ins", oldLine: "", newLine: b[j] }); j++; }
  }
  while (i < n) { ops.push({ op: "del", oldLine: a[i], newLine: "" }); i++; }
  while (j < m) { ops.push({ op: "ins", oldLine: "", newLine: b[j] }); j++; }
  return ops;
}

function countWords(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

export function textDiff(oldText: string, newText: string) {
  const a = paragraphs(oldText);
  const b = paragraphs(newText);
  const ops = lineOps(a, b);
  const blocks: DiffBlock[] = [];
  let added = 0;
  let removed = 0;
  let changed = 0;

  let i = 0;
  while (i < ops.length) {
    if (ops[i].op === "same") { i++; continue; }
    const dels: string[] = [];
    const inss: string[] = [];
    while (i < ops.length && ops[i].op !== "same") {
      if (ops[i].op === "del") dels.push(ops[i].oldLine);
      else inss.push(ops[i].newLine);
      i++;
    }
    const pairs = Math.min(dels.length, inss.length);
    for (let k = 0; k < pairs; k++) {
      const segments = wordSegments(dels[k], inss[k]);
      const diffWords = segments.filter((s) => s.op !== "same" && s.text.trim()).length;
      blocks.push({ op: "changed", oldText: dels[k], newText: inss[k], segments, diffWords });
      changed++;
    }
    for (let k = pairs; k < dels.length; k++) {
      blocks.push({
        op: "removed", oldText: dels[k], newText: "",
        segments: [{ op: "del", text: dels[k] }], diffWords: countWords(dels[k]),
      });
      removed++;
    }
    for (let k = pairs; k < inss.length; k++) {
      blocks.push({
        op: "added", oldText: "", newText: inss[k],
        segments: [{ op: "ins", text: inss[k] }], diffWords: countWords(inss[k]),
      });
      added++;
    }
  }

  const wordChanges = blocks.reduce((sum, blk) => sum + blk.diffWords, 0);
  return {
    changed: blocks.length > 0,
    blocks,
    addedBlocks: added,
    removedBlocks: removed,
    changedBlocks: changed,
    wordChanges,
  };
}

function findingMap(analysis: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of analysis?.findings ?? []) out[f.id] = f;
  return out;
}

export function structuralChanges(prevAnalysis: any, currAnalysis: any): DiffChange[] {
  const changes: DiffChange[] = [];
  const pPrimary = prevAnalysis?.deadline?.primary ?? null;
  const cPrimary = currAnalysis?.deadline?.primary ?? null;
  if ((pPrimary?.label ?? null) !== (cPrimary?.label ?? null)) {
    const before = pPrimary ? pPrimary.label : "none";
    const after = cPrimary ? cPrimary.label : "none";
    let detail = "Deadline text changed.";
    if (pPrimary && cPrimary && pPrimary.date !== cPrimary.date) {
      const d0 = Date.parse(pPrimary.date + "T00:00:00Z");
      const d1 = Date.parse(cPrimary.date + "T00:00:00Z");
      if (!Number.isNaN(d0) && !Number.isNaN(d1)) {
        const delta = Math.round((d1 - d0) / 86400000);
        if (delta < 0) detail = `Moved ${Math.abs(delta)} day${Math.abs(delta) !== 1 ? "s" : ""} earlier — submit before the new date.`;
        else if (delta > 0) detail = `Moved ${delta} day${delta !== 1 ? "s" : ""} later.`;
      }
    }
    changes.push({ kind: "deadline", severity: "critical", label: "Deadline changed", before, after, detail });
  }

  const pAi = prevAnalysis?.ai ?? {};
  const cAi = currAnalysis?.ai ?? {};
  if (pAi.status !== cAi.status) {
    changes.push({
      kind: "ai",
      severity: cAi.status === "banned" ? "critical" : "high",
      label: "AI policy changed",
      before: pAi.label ?? "unknown",
      after: cAi.label ?? "unknown",
      detail: "The rules now treat AI tools differently.",
    });
  }

  const pm = findingMap(prevAnalysis);
  const cm = findingMap(currAnalysis);
  for (const [fid, f] of Object.entries(cm)) {
    if (!(fid in pm)) {
      changes.push({
        kind: "finding_added", severity: f.severity, label: `New trap: ${f.title}`,
        before: null, after: f.severity, detail: f.why ?? "",
      });
    } else if (pm[fid].severity !== f.severity) {
      changes.push({
        kind: "finding_changed", severity: f.severity, label: `Risk level changed: ${f.title}`,
        before: pm[fid].severity ?? null, after: f.severity, detail: "",
      });
    }
  }
  for (const [fid, f] of Object.entries(pm)) {
    if (!(fid in cm)) {
      changes.push({
        kind: "finding_removed", severity: "info", label: `No longer flagged: ${f.title}`,
        before: f.severity ?? null, after: null, detail: "",
      });
    }
  }

  const pScore = prevAnalysis?.riskScore;
  const cScore = currAnalysis?.riskScore;
  if (pScore !== cScore) {
    const delta = (cScore ?? 0) - (pScore ?? 0);
    changes.push({
      kind: "score", severity: delta <= 0 ? "info" : "high", label: "Risk score",
      before: String(pScore), after: String(cScore), detail: `${delta >= 0 ? "+" : ""}${delta} points`,
    });
  }
  return changes;
}

export type SnapForDiff = { id: string; fetchedAt: string; text: string; analysis: any };

export function diffSnapshots(prev: SnapForDiff, curr: SnapForDiff): SnapshotDiff {
  const changes = structuralChanges(prev.analysis, curr.analysis);
  const text = textDiff(prev.text ?? "", curr.text ?? "");
  return {
    available: true,
    from: {
      id: prev.id, fetchedAt: prev.fetchedAt,
      riskScore: prev.analysis?.riskScore, verdict: prev.analysis?.verdict, verdictLabel: prev.analysis?.verdictLabel,
    },
    to: {
      id: curr.id, fetchedAt: curr.fetchedAt,
      riskScore: curr.analysis?.riskScore, verdict: curr.analysis?.verdict, verdictLabel: curr.analysis?.verdictLabel,
    },
    scoreDelta: (curr.analysis?.riskScore ?? 0) - (prev.analysis?.riskScore ?? 0),
    changeCount: changes.length,
    changes,
    text,
  };
}
