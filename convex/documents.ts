import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { analyze, newAnalysisTime } from "./lib/analyzer";
import { diffSnapshots } from "./lib/diff";
import { SAMPLES, SEED_REPORTS } from "./lib/samples";

const MAX_TEXT_CHARS = 60000;

// ---------------------------------------------------------------- helpers

// Cheap change detector (length + FNV-1a of the text); the local SQLite store uses SHA-256.
function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return text.length + ":" + (h >>> 0).toString(16).padStart(8, "0");
}

function liveDaysLeft(analysis: any, now: Date): number | null {
  const primary = analysis?.deadline?.primary;
  if (!primary?.date) return null;
  const [y, m, d] = String(primary.date).split("-").map(Number);
  const kstNow = new Date(now.getTime() + 9 * 3600 * 1000);
  const todayMs = Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate());
  return Math.round((Date.UTC(y, m - 1, d) - todayMs) / 86400000);
}

function withLive(analysis: any, now: Date) {
  const deadline = { ...(analysis?.deadline ?? {}) };
  if (deadline.primary) {
    const dl = liveDaysLeft(analysis, now);
    deadline.primary = { ...deadline.primary, daysLeft: dl };
    deadline.daysLeft = dl;
  }
  return { ...analysis, deadline };
}

function deadlineSummary(analysis: any, now: Date) {
  const dead = analysis?.deadline ?? {};
  const primary = dead.primary ?? null;
  return {
    found: Boolean(dead.found),
    conflict: Boolean(dead.conflict),
    label: primary?.label ?? null,
    kst: primary?.kst ?? null,
    date: primary?.date ?? null,
    daysLeft: liveDaysLeft(analysis, now),
    note: dead.note ?? "",
  };
}

async function snapshotsFor(ctx: QueryCtx, documentId: any) {
  return await ctx.db
    .query("snapshots")
    .withIndex("by_document_and_seq", (q) => q.eq("documentId", documentId))
    .order("asc")
    .collect();
}

function reportsFor(ctx: QueryCtx, documentId: any) {
  return ctx.db
    .query("reports")
    .withIndex("by_document", (q) => q.eq("documentId", documentId))
    .collect();
}

async function seedData(ctx: MutationCtx) {
  const docIdBySample: Record<string, any> = {};
  for (const sample of SAMPLES) {
    const first = sample.snapshots[0];
    const last = sample.snapshots[sample.snapshots.length - 1];
    const docId = await ctx.db.insert("documents", {
      title: sample.title,
      url: sample.url,
      source: sample.source,
      createdAt: first.fetchedAt,
      updatedAt: last.fetchedAt,
    });
    docIdBySample[sample.id] = docId;
    let seq = 0;
    for (const snap of sample.snapshots) {
      seq += 1;
      const when = new Date(snap.fetchedAt);
      await ctx.db.insert("snapshots", {
        documentId: docId,
        seq,
        text: snap.text,
        contentHash: contentHash(snap.text),
        fetchedAt: snap.fetchedAt,
        analysis: analyze(snap.text, sample.title, when),
      });
    }
  }
  for (const rep of SEED_REPORTS) {
    await ctx.db.insert("reports", {
      documentId: rep.documentId ? docIdBySample[rep.documentId] : undefined,
      category: rep.category,
      note: rep.note,
      alias: rep.alias,
      confirmCount: rep.confirmCount,
      createdAt: rep.createdAt,
    });
  }
}

// ---------------------------------------------------------------- queries

export const list = query({
  args: {},
  handler: async (ctx) => {
    const now = new Date();
    const docs = await ctx.db.query("documents").collect();
    const out: any[] = [];
    for (const d of docs) {
      const snaps = await snapshotsFor(ctx, d._id);
      if (!snaps.length) continue;
      const latest = snaps[snaps.length - 1];
      const prev = snaps.length > 1 ? snaps[snaps.length - 2] : null;
      const currA = withLive(latest.analysis, now);
      const prevA = prev ? prev.analysis : null;
      const currIds = (currA.findings ?? []).map((f: any) => f.id).sort().join(",");
      const prevIds = prevA ? (prevA.findings ?? []).map((f: any) => f.id).sort().join(",") : "";
      const changed = Boolean(
        prev &&
          (prevA.riskScore !== currA.riskScore ||
            prevA.verdict !== currA.verdict ||
            prevIds !== currIds ||
            prev.contentHash !== latest.contentHash),
      );
      const findings = currA.findings ?? [];
      out.push({
        id: d._id,
        title: d.title,
        url: d.url,
        source: d.source,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        snapshotCount: snaps.length,
        lastCheckedAt: latest.fetchedAt,
        riskScore: currA.riskScore ?? 0,
        verdict: currA.verdict,
        verdictLabel: currA.verdictLabel,
        verdictLine: currA.verdictLine,
        counts: currA.counts ?? {},
        deadline: deadlineSummary(currA, now),
        ai: { status: currA.ai?.status, label: currA.ai?.label },
        topFinding: findings.length ? findings[0].title : null,
        changedSincePrev: changed,
        scoreDelta: changed && prevA ? (currA.riskScore ?? 0) - (prevA.riskScore ?? 0) : 0,
        changedSinceAt: changed && prev ? prev.fetchedAt : null,
      });
    }
    out.sort((a, b) => {
      if (a.changedSincePrev !== b.changedSincePrev) return a.changedSincePrev ? -1 : 1;
      if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
      return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
    });
    return out;
  },
});

export const get = query({
  args: { id: v.id("documents") },
  handler: async (ctx, args) => {
    const now = new Date();
    const d = await ctx.db.get(args.id);
    if (!d) return null;
    const snaps = await snapshotsFor(ctx, d._id);
    if (!snaps.length) return null;
    const latest = snaps[snaps.length - 1];
    const prev = snaps.length > 1 ? snaps[snaps.length - 2] : null;

    const snapshot = {
      id: latest._id,
      seq: latest.seq,
      fetchedAt: latest.fetchedAt,
      contentHash: latest.contentHash,
      text: latest.text,
      analysis: withLive(latest.analysis, now),
    };
    const previous = prev
      ? {
          id: prev._id,
          seq: prev.seq,
          fetchedAt: prev.fetchedAt,
          contentHash: prev.contentHash,
          text: prev.text,
          analysis: withLive(prev.analysis, now),
        }
      : null;

    const diff = prev
      ? diffSnapshots(
          { id: prev._id, fetchedAt: prev.fetchedAt, text: prev.text, analysis: prev.analysis },
          { id: latest._id, fetchedAt: latest.fetchedAt, text: latest.text, analysis: latest.analysis },
        )
      : { available: false };

    const reportRows = await reportsFor(ctx, d._id);
    const reports = reportRows
      .map((r) => ({
        id: r._id,
        documentId: r.documentId,
        documentTitle: d.title,
        category: r.category,
        note: r.note,
        alias: r.alias,
        confirmCount: r.confirmCount,
        createdAt: r.createdAt,
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));

    return {
      document: {
        id: d._id,
        title: d.title,
        url: d.url,
        source: d.source,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        snapshotCount: snaps.length,
      },
      snapshot,
      previous,
      snapshotCount: snaps.length,
      diff,
      reports,
    };
  },
});

// ---------------------------------------------------------------- mutations

export const analyzeNew = mutation({
  args: {
    title: v.string(),
    url: v.optional(v.string()),
    text: v.string(),
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (!text) throw new Error("Paste the rules text to analyze");
    if (text.length > MAX_TEXT_CHARS) throw new Error("Text is too long (60,000 characters max)");
    const title = args.title.trim().slice(0, 140) || "Untitled document";
    const now = new Date();
    const stamp = newAnalysisTime(now);
    const docId = await ctx.db.insert("documents", {
      title,
      url: (args.url ?? "").trim().slice(0, 300),
      source: (args.source ?? "Pasted rules text").trim().slice(0, 60) || "Pasted rules text",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await ctx.db.insert("snapshots", {
      documentId: docId,
      seq: 1,
      text,
      contentHash: contentHash(text),
      fetchedAt: stamp,
      analysis: analyze(text, title, now),
    });
    return docId;
  },
});

export const addSnapshot = mutation({
  args: { id: v.id("documents"), text: v.string() },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (!text) throw new Error("Paste the latest rules text to compare");
    if (text.length > MAX_TEXT_CHARS) throw new Error("Text is too long (60,000 characters max)");
    const d = await ctx.db.get(args.id);
    if (!d) throw new Error("Document not found");
    const snaps = await snapshotsFor(ctx, d._id);
    const seq = snaps.length ? snaps[snaps.length - 1].seq + 1 : 1;
    const now = new Date();
    const stamp = newAnalysisTime(now);
    const snapshotId = await ctx.db.insert("snapshots", {
      documentId: d._id,
      seq,
      text,
      contentHash: contentHash(text),
      fetchedAt: stamp,
      analysis: analyze(text, d.title, now),
    });
    await ctx.db.patch(d._id, { updatedAt: stamp });
    return snapshotId;
  },
});

export const seedDemo = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("documents").first();
    if (existing) return { seeded: false };
    await seedData(ctx);
    return { seeded: true };
  },
});

export const resetDemo = mutation({
  args: {},
  handler: async (ctx) => {
    const snaps = await ctx.db.query("snapshots").collect();
    for (const s of snaps) await ctx.db.delete(s._id);
    const reports = await ctx.db.query("reports").collect();
    for (const r of reports) await ctx.db.delete(r._id);
    const docs = await ctx.db.query("documents").collect();
    for (const d of docs) await ctx.db.delete(d._id);
    await seedData(ctx);
    return { ok: true };
  },
});
