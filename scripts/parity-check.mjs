#!/usr/bin/env node
// Parity check: convex/lib/analyzer.ts + diff.ts (TypeScript) vs app/clausediff (Python).
// Bundles the TS engine with esbuild (already installed with Vite), runs the same
// four bundled samples at a frozen timestamp, and deep-compares with the Python output.
//
//   node scripts/parity-check.mjs
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = mkdtempSync(path.join(tmpdir(), "clausediff-parity-"));

const FILES = [
  ["northern-lights-a", "northern-lights-2027-a.md", "Northern Lights Short Film Festival 2027"],
  ["northern-lights-b", "northern-lights-2027-b.md", "Northern Lights Short Film Festival 2027"],
  ["civic-grant", "civic-tech-grant-2027.md", "Civic Tech Impact Grant 2027"],
  ["build-break", "build-break-2026.md", "Build Break 2026 (Convex.dev) — event terms"],
];
const NOW = new Date("2026-12-27T01:20:00Z");

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = sortKeys(value[k]);
    return out;
  }
  return value;
}

async function main() {
  const entry = path.join(tmp, "entry.ts");
  const outfile = path.join(tmp, "bundle.mjs");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(entry, [
    'export { analyze } from ' + JSON.stringify(path.join(root, "convex/lib/analyzer.ts")) + ";",
    'export { diffSnapshots } from ' + JSON.stringify(path.join(root, "convex/lib/diff.ts")) + ";",
  ].join("\n"));
  await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", outfile, logLevel: "silent" });
  const mod = await import(pathToFileURL(outfile).href);

  const texts = {};
  const analyses = {};
  for (const [key, file, title] of FILES) {
    texts[key] = readFileSync(path.join(root, "app/data/samples", file), "utf8");
    analyses[key] = mod.analyze(texts[key], title, NOW);
  }
  const diff = mod.diffSnapshots(
    { id: "a", fetchedAt: "2026-12-20T09:00:00Z", text: texts["northern-lights-a"], analysis: analyses["northern-lights-a"] },
    { id: "b", fetchedAt: "2026-12-27T00:52:00Z", text: texts["northern-lights-b"], analysis: analyses["northern-lights-b"] },
  );
  const tsOut = { analyses, diff };

  const pyOut = JSON.parse(execFileSync("python3", [path.join(root, "app/tools/engine_dump.py")], { maxBuffer: 32 * 1024 * 1024 }).toString("utf8"));

  const a = JSON.stringify(sortKeys(pyOut));
  const b = JSON.stringify(sortKeys(tsOut));
  rmSync(tmp, { recursive: true, force: true });

  if (a !== b) {
    // find first difference for a readable report
    const pa = sortKeys(pyOut), pb = sortKeys(tsOut);
    function firstDiff(x, y, keyPath) {
      if (JSON.stringify(x) === JSON.stringify(y)) return null;
      if (x && y && typeof x === "object" && typeof y === "object") {
        const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
        for (const k of keys) {
          const d = firstDiff(x[k], y[k], keyPath + "." + k);
          if (d) return d;
        }
      }
      return { path: keyPath, python: x, typescript: y };
    }
    console.error("PARITY MISMATCH:", JSON.stringify(firstDiff(pa, pb, "$"), null, 2));
    process.exit(1);
  }
  const summary = Object.fromEntries(Object.entries(analyses).map(([k, v]) => [k, { score: v.riskScore, verdict: v.verdict, findings: v.findings.length }]));
  console.log(JSON.stringify({ ok: true, compared: ["analyses x4", "diff"], summary, diffScoreDelta: diff.scoreDelta, diffBlocks: diff.text.blocks.length }, null, 2));
}

main().catch((err) => { console.error(err); process.exit(1); });
