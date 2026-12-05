// Turn a captured CI log into a SHORT, useful set of check-run annotations.
//
// Why: GitHub surfaces at most ~10 file annotations per step, so
// `tail -n 120 | sed 's/^/::error::/'` fills the budget with stack-trace
// scaffolding and the actual failing assertion never appears. This script
// extracts the lines that explain the failure and emits a handful of
// ::error:: commands instead.
//
// It is read-only and never changes an exit code — the calling step already
// propagates the real status through PIPESTATUS. It always exits 0, so it can
// never fail or mask a step on its own.
//
// Usage: node scripts/ci-failure-summary.mjs <logfile> [maxLines]

import { readFileSync, existsSync } from 'node:fs';

const [, , logPath, maxArg] = process.argv;
const MAX = Number(maxArg) > 0 ? Number(maxArg) : 6;

if (!logPath || !existsSync(logPath)) {
  console.log(`::error::no log captured at ${logPath ?? '(none)'}`);
  process.exit(0);
}

const lines = readFileSync(logPath, 'utf8').split(/\r?\n/);

const picked = [];
const seen = new Set();

/** Keep one annotation line, de-duplicated, never empty. */
function keep(line, { allowFrame = false } = {}) {
  const trimmed = line.trim();
  if (!trimmed || seen.has(trimmed)) return;
  // `at ...` frames are noise, EXCEPT the one inside this repository, which is
  // the only thing that says which step of a suite failed.
  if (!allowFrame && /^at\s/.test(trimmed)) return;
  if (trimmed === '^') return;
  if (trimmed.startsWith('::error::')) return;
  seen.add(trimmed);
  picked.push(trimmed.slice(0, 400));
}

// 1. Playwright's actionability detail: WHY a click/fill never became possible
//    (not visible, outside the viewport, intercepts pointer events, ...).
const callLogAt = lines.findIndex((l) => /Call log:/.test(l));
if (callLogAt !== -1) {
  for (const line of lines.slice(callLogAt + 1)) {
    if (picked.length >= 3) break;
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('}') || /^\s*name:/.test(line)) break;
    if (/^at\s/.test(t)) continue;
    keep(t);
  }
}

// 2. The failing assertion, or the suite's own failure marker.
const OWN_FRAME = /^\s*at\s/;
for (const pattern of [
  /ASSERT FAILED/i,
  /^\s*✗/,
  /\bFAILED\b/,
  /TimeoutError|Timeout \d+ms exceeded/,
  /\bError:\s/,
  /^--- FAIL/,
  /\bpanic:/,
]) {
  for (const line of lines) {
    if (picked.length >= MAX) break;
    if (pattern.test(line)) keep(line);
  }
  if (picked.length >= MAX) break;
}

// 3. The in-repository stack frame: which step of which suite.
if (picked.length < MAX) {
  const own = lines.find((l) => OWN_FRAME.test(l) && /(scripts|src)[/\\]/.test(l));
  if (own) keep(own, { allowFrame: true });
}

// 4. Fall back to the last lines that carry content.
if (picked.length === 0) {
  for (const line of [...lines].reverse()) {
    if (picked.length >= MAX) break;
    keep(line);
  }
}

console.log(`::error::${picked.length} diagnostic line(s) from ${logPath}:`);
for (const line of picked) console.log(`::error::${line.replace(/%/g, '%25')}`);
