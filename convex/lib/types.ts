// Shared JSON shapes for the ClauseDiff analysis document (stored in snapshots.analysis).

import type { DeadlineSummary } from "./deadline";

export type Finding = {
  id: string;
  category: string;
  severity: string;
  weight: number;
  title: string;
  why: string;
  question: string;
  quote: string | null;
  match: string | null;
  source: "rule" | "engine";
};

export type Positive = {
  id: string;
  category: string;
  label: string;
  quote: string;
  match: string;
};

export type AiInfo = {
  status: "banned" | "declare" | "allowed" | "unclear" | "none";
  label: string;
  quote: string | null;
};

export type Draft = { subject: string; body: string } | null;

export type Analysis = {
  engine: { version: string; name: string; rules: number; llm: string };
  riskScore: number;
  verdict: string;
  verdictLabel: string;
  verdictLine: string;
  counts: Record<string, number>;
  findings: Finding[];
  positives: Positive[];
  deadline: DeadlineSummary;
  ai: AiInfo;
  draft: Draft;
  categories: Record<string, { label: string }>;
  severities: Record<string, { label: string; rank: number }>;
  analyzedAt: string;
};

export type DiffBlock = {
  op: "changed" | "added" | "removed";
  oldText: string;
  newText: string;
  segments: { op: "same" | "del" | "ins"; text: string }[];
  diffWords: number;
};

export type DiffChange = {
  kind: string;
  severity: string;
  label: string;
  before: string | null;
  after: string | null;
  detail: string;
};

export type SnapshotDiff = {
  available: boolean;
  from?: { id: string; fetchedAt: string; riskScore: number; verdict: string; verdictLabel: string };
  to?: { id: string; fetchedAt: string; riskScore: number; verdict: string; verdictLabel: string };
  scoreDelta?: number;
  changeCount?: number;
  changes?: DiffChange[];
  text?: {
    changed: boolean;
    blocks: DiffBlock[];
    addedBlocks: number;
    removedBlocks: number;
    changedBlocks: number;
    wordChanges: number;
  };
};
