// ClauseDiff deterministic rule engine (TypeScript mirror of app/clausediff/engine.py).
// analyze(text, title, nowUtc) -> Analysis. No network, no LLM, no randomness.
// The rulebook (rules.ts) is generated from the same rules.json the Python engine loads.

import { RULES } from "./rules";
import { summarizeDeadline } from "./deadline";
import type { AiInfo, Analysis, Draft, Finding, Positive } from "./types";

export const ENGINE_VERSION = "1.0.0";
const QUOTE_MAX = 260;

const SENTENCE_SPLIT = /(?<=[.!?。！？])\s+/;

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const rawLine of (text ?? "").split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    line = line.replace(/^#{1,6}\s+/, "");
    line = line.replace(/^[-*+]\s+/, "");
    line = line.replace(/^>\s*/, "");
    for (const piece of line.split(SENTENCE_SPLIT)) {
      const s = piece.replace(/\s+/g, " ").trim();
      if (s) out.push(s);
    }
  }
  return out;
}

function clip(s: string, limit: number = QUOTE_MAX): string {
  const t = (s ?? "").trim();
  return t.length <= limit ? t : t.slice(0, limit - 3) + "...";
}

type CompiledRule = { rule: (typeof RULES)["rules"][number]; patterns: RegExp[]; negate: RegExp[] };
type CompiledPositive = { positive: (typeof RULES)["positives"][number]; patterns: RegExp[]; negate: RegExp[] };

function ci(p: string): RegExp {
  return new RegExp(p, "i");
}
function gi(p: string): RegExp {
  return new RegExp(p, "gi");
}

const COMPILED: {
  rules: CompiledRule[];
  positives: CompiledPositive[];
  ai: { context: RegExp[]; banned: RegExp[]; declare: RegExp[]; allow: RegExp[] };
  payoutIntl: { payoutContext: RegExp[]; paymentDetail: RegExp[] };
} = {
  rules: RULES.rules.map((rule) => ({
    rule,
    patterns: rule.patterns.map(ci),
    negate: (rule.negate ?? []).map(gi),
  })),
  positives: RULES.positives.map((positive) => ({
    positive,
    patterns: positive.patterns.map(ci),
    negate: (positive.negate ?? []).map(gi),
  })),
  ai: {
    context: RULES.aiPolicy.context.map(ci),
    banned: RULES.aiPolicy.banned.map(ci),
    declare: RULES.aiPolicy.declare.map(ci),
    allow: RULES.aiPolicy.allow.map(ci),
  },
  payoutIntl: {
    payoutContext: RULES.payoutIntl.payoutContext.map(ci),
    paymentDetail: RULES.payoutIntl.paymentDetail.map(ci),
  },
};

function firstPatternHit(patterns: RegExp[], negate: RegExp[], sentences: string[]): { sentence: string; match: string } | null {
  for (const pat of patterns) {
    for (const s of sentences) {
      const m = pat.exec(s);
      if (!m) continue;
      const lo = Math.max(0, m.index - 40);
      const hi = Math.min(s.length, m.index + m[0].length + 20);
      let negated = false;
      for (const neg of negate) {
        for (const nm of s.matchAll(neg)) {
          const ns = nm.index ?? 0;
          const ne = ns + nm[0].length;
          if (ne > lo && ns < hi) { negated = true; break; }
        }
        if (negated) break;
      }
      if (!negated) return { sentence: s, match: m[0] };
    }
  }
  return null;
}

function engineFinding(
  id: string, category: string, severity: string, weight: number,
  title: string, why: string, question: string,
  quote: string | null, match: string | null,
): Finding {
  return { id, category, severity, weight, title, why, question, quote, match, source: "engine" };
}

function analyzeAi(sentences: string[]): { findings: Finding[]; aiInfo: AiInfo; positive: Positive | null } {
  const ai = COMPILED.ai;
  const hits: { banned: { sentence: string; match: string } | null; declare: { sentence: string; match: string } | null; allow: { sentence: string; match: string } | null } = {
    banned: null, declare: null, allow: null,
  };
  let mention: string | null = null;
  for (const s of sentences) {
    if (!ai.context.some((p) => p.test(s))) continue;
    if (mention === null) mention = s;
    if (hits.banned === null) {
      for (const p of ai.banned) {
        const m = p.exec(s);
        if (m) { hits.banned = { sentence: s, match: m[0] }; break; }
      }
    }
    if (hits.declare === null) {
      for (const p of ai.declare) {
        const m = p.exec(s);
        if (m) { hits.declare = { sentence: s, match: m[0] }; break; }
      }
    }
    if (hits.allow === null) {
      for (const p of ai.allow) {
        const m = p.exec(s);
        if (m) { hits.allow = { sentence: s, match: m[0] }; break; }
      }
    }
  }

  const findings: Finding[] = [];
  let positive: Positive | null = null;
  let status: AiInfo["status"];
  let label: string;

  if (hits.banned !== null) {
    findings.push(engineFinding(
      "ai_banned", "ai", "critical", 30,
      "AI is banned or pushed into a separate award",
      "The rules exclude AI-made work from the main prize. AI work may only compete for a separate or smaller award, or not at all.",
      "May a work built mostly with AI tools enter the main award, and if not, which award can it enter?",
      clip(hits.banned.sentence), hits.banned.match,
    ));
    status = "banned";
    label = "Banned in the main category";
  } else if (hits.declare !== null) {
    status = "declare";
    label = "Allowed only if declared";
  } else if (hits.allow !== null) {
    status = "allowed";
    label = "Allowed";
  } else if (mention !== null) {
    status = "unclear";
    label = "Mentioned, no clear rule";
  } else {
    status = "none";
    label = "No AI clause found";
  }

  if (hits.declare !== null && hits.banned === null) {
    findings.push(engineFinding(
      "ai_declare_required", "ai", "medium", 10,
      "AI use must be declared",
      "You can use AI tools, but the entry form or submission must say how and where you used them. Missing this can get you disqualified.",
      "What level of AI use must be declared, and in what format?",
      clip(hits.declare.sentence), hits.declare.match,
    ));
  } else if (hits.declare !== null && hits.banned !== null) {
    findings.push(engineFinding(
      "ai_declare_required", "ai", "medium", 10,
      "Partial AI use must be declared",
      "Even where AI is barred from the main category, partial use has to be declared in the form.",
      "What level of AI use must be declared, and in what format?",
      clip(hits.declare.sentence), hits.declare.match,
    ));
  } else if (status === "unclear" && mention !== null) {
    findings.push(engineFinding(
      "ai_unclear", "ai", "medium", 8,
      "AI is mentioned, but the rule is unclear",
      "AI appears in the rules without a clear yes or no. Absence of a ban is not permission.",
      "Are AI tools allowed, and must their use be disclosed?",
      clip(mention), null,
    ));
  } else if (status === "none") {
    findings.push(engineFinding(
      "ai_unmentioned", "ai", "medium", 8,
      "No AI clause found",
      "The rules never mention AI tools. Absence is not permission — ask before you build with AI.",
      "Are AI tools allowed in this event, and must their use be disclosed?",
      null, null,
    ));
  }

  if (status === "declare" || status === "allowed") {
    const src = status === "declare" ? hits.declare! : hits.allow!;
    positive = {
      id: "ai_allowed",
      category: "ai",
      label: status === "declare" ? "AI tools allowed (must declare)" : "AI tools allowed",
      quote: clip(src.sentence),
      match: src.match,
    };
  }

  let quote: string | null = null;
  for (const key of ["banned", "declare", "allow"] as const) {
    if (hits[key] !== null) { quote = clip(hits[key]!.sentence); break; }
  }
  if (quote === null && mention !== null) quote = clip(mention);

  return { findings, aiInfo: { status, label, quote }, positive };
}

function analyzePayoutIntl(sentences: string[], worldwide: boolean): Finding[] {
  const findText = sentences.join("\n");
  let payoutSent: string | null = null;
  for (const s of sentences) {
    if (COMPILED.payoutIntl.payoutContext.some((p) => p.test(s))) { payoutSent = s; break; }
  }
  if (payoutSent === null) return [];
  const isWorldwide = worldwide || /\b(?:worldwide|everywhere|all countries|around the world)\b/i.test(findText);
  if (!isWorldwide) return [];
  if (COMPILED.payoutIntl.paymentDetail.some((p) => p.test(findText))) return [];
  return [engineFinding(
    "payout_intl_unclear", "payout", "medium", 8,
    "Payment to overseas winners is not explained",
    "The call is open worldwide but never says how a prize reaches a winner abroad — bank transfer, card or courier.",
    "How is the prize paid to a winner living abroad (currency, method, fees), and what taxes apply?",
    clip(payoutSent), null,
  )];
}

export function makeDraft(title: string, findings: Finding[]): Draft {
  const seen: string[] = [];
  for (const f of findings) {
    const q = (f.question ?? "").trim();
    if (q && !seen.includes(q)) seen.push(q);
  }
  if (!seen.length) return null;
  const name = (title ?? "").trim() || "this call";
  const lines = [
    "Hello,",
    "",
    `I am preparing an entry for ${name} and would like to confirm a few points in the rules before I start:`,
    "",
  ];
  seen.slice(0, 7).forEach((q, i) => lines.push(`${i + 1}. ${q}`));
  lines.push("", "Could you confirm these points in writing? Thank you.");
  return { subject: `${name} — questions before I enter`, body: lines.join("\n") };
}

export function newAnalysisTime(nowUtc: Date): string {
  return nowUtc.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function analyze(text: string, title: string = "", nowUtc: Date = new Date()): Analysis {
  const sentences = splitSentences(text);
  const findings: Finding[] = [];

  // 1) rulebook
  for (const entry of COMPILED.rules) {
    const hit = firstPatternHit(entry.patterns, entry.negate, sentences);
    if (!hit) continue;
    findings.push({
      id: entry.rule.id,
      category: entry.rule.category,
      severity: entry.rule.severity,
      weight: entry.rule.weight,
      title: entry.rule.title,
      why: entry.rule.why,
      question: entry.rule.question,
      quote: clip(hit.sentence),
      match: hit.match,
      source: "rule",
    });
  }

  // 2) positives
  const positives: Positive[] = [];
  let worldwide = false;
  for (const entry of COMPILED.positives) {
    const hit = firstPatternHit(entry.patterns, entry.negate, sentences);
    if (!hit) continue;
    positives.push({
      id: entry.positive.id,
      category: entry.positive.category,
      label: entry.positive.label,
      quote: clip(hit.sentence),
      match: hit.match,
    });
    if (entry.positive.id === "elig_worldwide") worldwide = true;
  }

  // 3) AI policy
  const ai = analyzeAi(sentences);
  findings.push(...ai.findings);
  if (ai.positive) positives.unshift(ai.positive);

  // 4) deadline
  const deadline = summarizeDeadline(sentences, RULES.deadline.keywords, nowUtc);
  if (!deadline.found) {
    findings.push(engineFinding(
      "deadline_missing", "deadline", "medium", 6,
      "No deadline found",
      "No date-bearing deadline sentence was found. It may be on another page — check the application form too.",
      "What is the exact submission deadline, including the time zone?",
      null, null,
    ));
  } else if (deadline.conflict) {
    const joined = deadline.all.map((r) => r.sentence).join(" ");
    findings.push(engineFinding(
      "deadline_conflict", "deadline", "critical", 20,
      "Conflicting deadlines in the same document",
      deadline.note,
      "Which deadline is final, and at what time and time zone? Will you confirm it in writing?",
      clip(joined, 300),
      deadline.all.map((r) => r.label).join(" / "),
    ));
  }

  // 5) overseas payment not explained
  findings.push(...analyzePayoutIntl(sentences, worldwide));

  // sort: severity rank desc, weight desc, id
  const rankOf = (sev: string): number => (RULES.severities as Record<string, { rank: number }>)[sev]?.rank ?? 0;
  findings.sort((a, b) => {
    const r = rankOf(b.severity) - rankOf(a.severity);
    if (r !== 0) return r;
    if (b.weight !== a.weight) return b.weight - a.weight;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const total = Math.min(RULES.maxScore, findings.reduce((sum, f) => sum + f.weight, 0));
  let verdict: { key: string; min: number; label: string; line: string } = RULES.verdicts[RULES.verdicts.length - 1];
  for (const v of RULES.verdicts) {
    if (total >= v.min) { verdict = v; break; }
  }

  const counts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: findings.length };
  for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;

  return {
    engine: { version: RULES.version, name: RULES.name, rules: RULES.rules.length, llm: "none" },
    riskScore: total,
    verdict: verdict.key,
    verdictLabel: verdict.label,
    verdictLine: verdict.line,
    counts,
    findings,
    positives,
    deadline,
    ai: ai.aiInfo,
    draft: makeDraft(title, findings),
    categories: RULES.categories,
    severities: RULES.severities,
    analyzedAt: newAnalysisTime(nowUtc),
  };
}
