// Turn a captured CI log into a SHORT, useful set of check-run annotations.
//
// Why: GitHub surfaces at most ~10 file annotations per step, so `tail -n 120 |
// sed 's/^/::error::/'` fills the budget with stack-trace scaffolding and the
// actual failing assertion never appears. This script extracts the lines that
// explain the failure and emits them as a handful of ::error:: commands.
//
// It is read-only and never changes an exit code — the calling step already
// propagates the real status. It exits 0 even when nothing matches, so it can
// never fail a step on its own.
//
// Usage: node scripts/ci-failure-summary.mjs <logfile> [maxLines]

import { readFileSync, existsSync } from 'node:fs';

const [, , logPath, maxArg] = process.argv;
const MAX = Number(maxArg) > 0 ? Number(maxArg) : 6;

if (!logPath || !existsSync(logPath)) {
  console.log(`::error::no log captured at ${logPath ?? '(none)'}`);
  process.exit(0);
}

const text = readFileSync(logPath, 'utf8');
const lines = text.split(/\r?\n/);

/** Ordered by usefulness: the first patterns that match win. */
const PATTERNS = [
  /ASSERT FAILED/i,
  /^\s*✗/,            // the suites' own failure marker
  /\bFAILED\b/,
  /TimeoutError|waitForFunction|waitForSelector|Timeout \d+ms exceeded/,
  /\bError:\s/,
  /^--- FAIL/,
  /\bpanic:/,
  /cannot|expected .* but got|failed to/i,
];

const seen = new Set();
const picked = [];
const push = (line) => {
  const trimmed = line.trim();
  if (!trimmed || seen.has(trimmed)) return;
  if (/^at\s/.test(trimmed) || trimmed === '^') return; // stack frames add nothing to the summary
  if (/^::error::/.test(trimmed)) return;
  seen.add(trimmed);
  picked.push(trimmed);
};

for (const pattern of PATTERNS) {
  for (const line of lines) {
    if (picked.length >= MAX) break;
    if (pattern.test(line)) push(line.slice(0, 400));
  }
  if (picked.length >= MAX) break;
}

if (picked.length === 0) {
  // Fall back to the last few lines that actually carry content.
  for (const line of [...lines].reverse()) {
    if (picked.length >= MAX) break;
    if (line.trim()) push(line.slice(0, 400));
  }
}

console.log(`::error::${picked.length} diagnostic line(s) from ${logPath}:`);
for (const line of picked) console.log(`::error::${line.replace(/%/g, '%25').replace(/\r/g, '')}`);
