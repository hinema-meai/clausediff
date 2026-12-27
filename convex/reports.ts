import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { newAnalysisTime } from "./lib/analyzer";
import { RULES } from "./lib/rules";

const MAX_NOTE_CHARS = 280;
const MAX_ALIAS_CHARS = 24;
const CATEGORIES: Record<string, { label: string }> = RULES.categories;

// Community trap reports. The list query is reactive: a new report or a
// confirmation in one tab appears in every other tab without a reload.
export const list = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(100, args.limit ?? 40));
    const rows = await ctx.db.query("reports").withIndex("by_created").order("desc").take(limit);
    const titleCache: Record<string, string | null> = {};
    const out = [];
    for (const r of rows) {
      let documentTitle: string | null = null;
      if (r.documentId) {
        if (!(r.documentId in titleCache)) {
          const doc = await ctx.db.get(r.documentId);
          titleCache[r.documentId] = doc ? doc.title : null;
        }
        documentTitle = titleCache[r.documentId];
      }
      out.push({
        id: r._id,
        documentId: r.documentId ?? null,
        documentTitle,
        category: r.category,
        note: r.note,
        alias: r.alias,
        confirmCount: r.confirmCount,
        createdAt: r.createdAt,
      });
    }
    return out;
  },
});

export const add = mutation({
  args: {
    documentId: v.optional(v.id("documents")),
    category: v.string(),
    note: v.string(),
    alias: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!(args.category in CATEGORIES)) throw new Error("Unknown category");
    const note = args.note.trim();
    if (!note) throw new Error("Write a short note about the trap");
    if (note.length > MAX_NOTE_CHARS) throw new Error("Keep the note to 280 characters or less");
    if (args.documentId) {
      const doc = await ctx.db.get(args.documentId);
      if (!doc) throw new Error("Unknown document");
    }
    const alias = (args.alias ?? "").trim().slice(0, MAX_ALIAS_CHARS) || "Anonymous";
    const id = await ctx.db.insert("reports", {
      documentId: args.documentId,
      category: args.category,
      note,
      alias,
      confirmCount: 0,
      createdAt: newAnalysisTime(new Date()),
    });
    return id;
  },
});

export const confirm = mutation({
  args: { id: v.id("reports") },
  handler: async (ctx, args) => {
    const r = await ctx.db.get(args.id);
    if (!r) throw new Error("Report not found");
    await ctx.db.patch(r._id, { confirmCount: r.confirmCount + 1 });
    return r.confirmCount + 1;
  },
});
