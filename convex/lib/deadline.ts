// ClauseDiff deadline extraction and time-zone conversion (TypeScript mirror of app/clausediff/deadline.py).
// Offsets use standard time; daylight-saving zones are not adjusted.

export type DateSpan = { start: number; end: number; ymd: [number, number, number]; text: string };

export type DeadlineRecord = {
  date: string;
  dateNum: [number, number, number];
  time: string | null;
  tz: string | null;
  label: string;
  raw: string;
  isoUtc: string | null;
  kst: string | null;
  sentence: string;
  dateText: string;
};

export type DeadlineSummary = {
  found: boolean;
  primary: (DeadlineRecord & { daysLeft: number }) | null;
  all: DeadlineRecord[];
  conflict: boolean;
  dates: string[];
  note: string;
  daysLeft: number | null;
};

const TZ_OFFSETS: Record<string, number> = {
  PT: -480, PST: -480, PDT: -420,
  MT: -420, MST: -420, MDT: -360,
  ET: -300, EST: -300, EDT: -240,
  UTC: 0, GMT: 0,
  CET: 60, CEST: 120,
  JST: 540, KST: 540,
  AEST: 600, AEDT: 660,
};

const TZ_KEYS = Object.keys(TZ_OFFSETS).sort((a, b) => b.length - a.length);
const TZ_RE = new RegExp("\\b(" + TZ_KEYS.join("|") + ")\\b", "gi");

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
};
const MONTH_ALT =
  "January|February|March|April|May|June|July|August|September|October|" +
  "November|December|Sept|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
const MONTH_SHORT = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function datePatterns(): { kind: string; re: RegExp }[] {
  return [
    { kind: "iso", re: /(?<!\d)(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])(?!\d)/gi },
    { kind: "dmy", re: new RegExp("(?<!\\d)(\\d{1,2})\\s+(" + MONTH_ALT + ")\\b\\.?,?\\s+(20\\d{2})(?!\\d)", "gi") },
    { kind: "mdy", re: new RegExp("\\b(" + MONTH_ALT + ")\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})(?!\\d)", "gi") },
    { kind: "ko", re: /(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g },
    { kind: "cjk", re: /(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g },
  ];
}

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseDate(kind: string, m: RegExpMatchArray): [number, number, number] | null {
  let y: number, mo: number, d: number;
  if (kind === "iso") {
    y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]);
  } else if (kind === "dmy") {
    d = Number(m[1]); mo = MONTHS[(m[2] || "").toLowerCase()] ?? 0; y = Number(m[3]);
  } else if (kind === "mdy") {
    mo = MONTHS[(m[1] || "").toLowerCase()] ?? 0; d = Number(m[2]); y = Number(m[3]);
  } else {
    y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]);
  }
  if (!validYmd(y, mo, d)) return null;
  return [y, mo, d];
}

function findDates(sentence: string): DateSpan[] {
  const found: DateSpan[] = [];
  for (const { kind, re } of datePatterns()) {
    for (const m of sentence.matchAll(re)) {
      const ymd = parseDate(kind, m);
      if (!ymd || m.index === undefined) continue;
      found.push({ start: m.index, end: m.index + m[0].length, ymd, text: m[0].trim() });
    }
  }
  found.sort((a, b) => (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)));
  const deduped: DateSpan[] = [];
  for (const item of found) {
    if (deduped.length && item.start < deduped[deduped.length - 1].end) continue;
    deduped.push(item);
  }
  return deduped;
}

function spanDist(start: number, end: number, spanStart: number, spanEnd: number): number {
  if (end <= spanStart) return spanStart - end;
  if (start >= spanEnd) return start - spanEnd;
  return 0;
}

type TimeCand = { start: number; end: number; time: string; raw: string };

function findTime(sentence: string, start: number, end: number): { time: string | null; raw: string | null } {
  const cands: TimeCand[] = [];
  const ampm = /(?<!\d)(\d{1,2})(?::([0-5]\d))?\s*(AM|PM|am|pm)\.?/g;
  for (const m of sentence.matchAll(ampm)) {
    const h = Number(m[1]);
    const mi = m[2] ? Number(m[2]) : 0;
    if (h < 1 || h > 12 || m.index === undefined) continue;
    const isPm = m[3].toUpperCase() === "PM";
    const h24 = (h % 12) + (isPm ? 12 : 0);
    cands.push({
      start: m.index, end: m.index + m[0].length,
      time: String(h24).padStart(2, "0") + ":" + String(mi).padStart(2, "0"),
      raw: m[0].trim(),
    });
  }
  const h24re = /(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g;
  for (const m of sentence.matchAll(h24re)) {
    if (m.index === undefined) continue;
    const s0 = m.index;
    const e0 = s0 + m[0].length;
    if (cands.some((c) => c.start <= s0 && s0 < c.end)) continue;
    cands.push({
      start: s0, end: e0,
      time: String(Number(m[1])).padStart(2, "0") + ":" + m[2],
      raw: m[0].trim(),
    });
  }
  if (!cands.length) return { time: null, raw: null };
  let best = cands[0];
  let bestD = spanDist(best.start, best.end, start, end);
  for (const c of cands.slice(1)) {
    const d = spanDist(c.start, c.end, start, end);
    if (d < bestD) { best = c; bestD = d; }
  }
  return { time: best.time, raw: best.raw };
}

function findTz(sentence: string, start: number, end: number): string | null {
  let best: { tz: string; start: number; end: number } | null = null;
  let bestD = Infinity;
  for (const m of sentence.matchAll(TZ_RE)) {
    if (m.index === undefined) continue;
    const s0 = m.index;
    const e0 = s0 + m[0].length;
    const d = spanDist(s0, e0, start, end);
    if (d < bestD) { best = { tz: m[1].toUpperCase(), start: s0, end: e0 }; bestD = d; }
  }
  return best ? best.tz : null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function fmtDate(y: number, m: number, d: number): string {
  return `${d} ${MONTH_SHORT[m]} ${y}`;
}

function fmtKst(utcMs: number): string {
  const k = new Date(utcMs + 9 * 3600 * 1000);
  return `${k.getUTCDate()} ${MONTH_SHORT[k.getUTCMonth() + 1]} ${k.getUTCFullYear()}, ${pad2(k.getUTCHours())}:${pad2(k.getUTCMinutes())} KST`;
}

export function extractDeadlines(sentences: string[], keywords: string[]): DeadlineRecord[] {
  const kwRx = keywords.map((k) => new RegExp(k, "i"));
  const records: DeadlineRecord[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    if (!kwRx.some((rx) => rx.test(s))) continue;
    for (const dm of findDates(s)) {
      const [y, m, d] = dm.ymd;
      const { time, raw: timeRaw } = findTime(s, dm.start, dm.end);
      const tz = findTz(s, dm.start, dm.end);
      const key = `${y}-${m}-${d}|${time ?? ""}|${tz ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let isoUtc: string | null = null;
      let kst: string | null = null;
      if (time && tz) {
        const [hh, mm] = time.split(":").map(Number);
        const utcMs = Date.UTC(y, m - 1, d, hh, mm) - (TZ_OFFSETS[tz] ?? 0) * 60000;
        const u = new Date(utcMs);
        isoUtc = `${u.getUTCFullYear()}-${pad2(u.getUTCMonth() + 1)}-${pad2(u.getUTCDate())}T${pad2(u.getUTCHours())}:${pad2(u.getUTCMinutes())}Z`;
        kst = fmtKst(utcMs);
      }

      let label = fmtDate(y, m, d);
      if (time) label += `, ${time}` + (tz ? ` ${tz}` : "");
      let raw = dm.text;
      if (timeRaw) raw += ` ${timeRaw}`;
      if (tz) raw += ` ${tz}`;

      records.push({
        date: `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`,
        dateNum: [y, m, d],
        time,
        tz,
        label,
        raw,
        isoUtc,
        kst,
        sentence: s.length <= 260 ? s : s.slice(0, 257) + "...",
        dateText: dm.text,
      });
    }
  }
  return records;
}

function daysBetweenDeadlineAndTodayKst(dateNum: [number, number, number], nowUtc: Date): number {
  const k = new Date(nowUtc.getTime() + 9 * 3600 * 1000);
  const todayMs = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  const deadMs = Date.UTC(dateNum[0], dateNum[1] - 1, dateNum[2]);
  return Math.round((deadMs - todayMs) / 86400000);
}

export function summarizeDeadline(sentences: string[], keywords: string[], nowUtc: Date): DeadlineSummary {
  const records = extractDeadlines(sentences, keywords);
  if (!records.length) {
    return { found: false, primary: null, all: [], conflict: false, dates: [], note: "", daysLeft: null };
  }
  const ordered = records.slice().sort((a, b) => {
    const da = a.date + "T" + (a.time ?? "00:00");
    const db = b.date + "T" + (b.time ?? "00:00");
    return da < db ? -1 : da > db ? 1 : 0;
  });
  const primary = { ...ordered[0], daysLeft: daysBetweenDeadlineAndTodayKst(ordered[0].dateNum, nowUtc) };
  const distinctDates = Array.from(new Set(records.map((r) => r.date))).sort();
  const conflict = distinctDates.length > 1;
  const labels = ordered.map((r) => r.label);

  let note: string;
  if (conflict) {
    note = `${distinctDates.length} different deadlines appear in the text: ${labels.join(", ")}. Submit before the earliest (${primary.label}).`;
  } else if (primary.isoUtc) {
    note = `${primary.label} converts to ${primary.kst} (standard-time offset).`;
  } else if (primary.time && !primary.tz) {
    note = "A time is given but no time zone. Confirm which zone the organiser means.";
  } else {
    note = "Date only, with no time or time zone stated.";
  }

  return {
    found: true,
    primary,
    all: ordered,
    conflict,
    dates: distinctDates,
    note,
    daysLeft: primary.daysLeft,
  };
}
