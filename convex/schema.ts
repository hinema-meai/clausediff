import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// Table names and field names mirror app/clausediff/store.py (SQLite) so the
// local reference demo and the Convex deployment behave the same.
export default defineSchema({
  documents: defineTable({
    title: v.string(),
    url: v.string(),
    source: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index("by_updated", ["updatedAt"]),

  snapshots: defineTable({
    documentId: v.id("documents"),
    seq: v.number(),
    text: v.string(),
    // Cheap change detector (length + FNV-1a of the text); the local SQLite store uses SHA-256.
    contentHash: v.string(),
    fetchedAt: v.string(),
    // Full analysis document produced by convex/lib/analyzer.ts (see lib/types.ts).
    // Stored as JSON so a snapshot is an immutable record of what the rules said.
    analysis: v.any(),
  }).index("by_document_and_seq", ["documentId", "seq"]),

  reports: defineTable({
    documentId: v.optional(v.id("documents")),
    category: v.string(),
    note: v.string(),
    alias: v.string(),
    confirmCount: v.number(),
    createdAt: v.string(),
  })
    .index("by_created", ["createdAt"])
    .index("by_document", ["documentId"]),
});
