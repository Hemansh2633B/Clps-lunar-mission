// Static guard for the GitHub Actions workflow files.
//
// Why this exists: CI run 47527371032 failed before any job started because
// `.github/workflows/ci.yml` contained JavaScript-style `//` comments inside a
// `jobs:` block. YAML only recognises `#` as a comment introducer, so the
// parser saw `// one Horizons query, ...` as a mapping key with no colon and
// rejected the ENTIRE workflow file. GitHub reported "This run likely failed
// because of a workflow file issue" and produced zero jobs.
//
// This script has NO dependencies and no YAML library: it enforces the small set
// of structural invariants that would have caught that defect, plus the job
// inventory the CI contract in docs/ci-governance.md depends on. It is
// deliberately conservative — it fails on things that are always wrong, never on
// style preferences.
//
// Usage: node scripts/ci-workflow-check.mjs [file ...]
// Exits non-zero on the first structural problem found.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const WORKFLOW_DIR = '.github/workflows';
const files = process.argv.length > 2
  ? process.argv.slice(2)
  : readdirSync(WORKFLOW_DIR)
      .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
      .map((f) => join(WORKFLOW_DIR, f));

const failures = [];
const notes = [];
const fail = (file, line, msg) => failures.push(`${file}${line ? `:${line}` : ''} — ${msg}`);

/** The five jobs the current CI contract promises (docs/ci-governance.md §10). */
const EXPECTED_JOBS = ['quality', 'smoke-test', 'vercel-build', 'spice-validation', 'browser'];
/** Exact check names the owner should require in branch protection. */
const EXPECTED_CHECK_NAMES = [
  'Typecheck · build · unit · geometry · native backend · parity',
  'Live-endpoint smoke test (health, config, Horizons, LOLA, imagery)',
  'Vercel build output (Go function executed locally)',
  'Independent SPICE validation (fetched kernels)',
  'Browser E2E (mission · terrain · space · onboarding · data hub)',
];

function checkCommentSyntax(file, text) {
  const lines = text.split('\n');
  let blockIndent = null; // inside a YAML block scalar (| or >)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const indent = raw.length - raw.trimStart().length;

    if (blockIndent !== null) {
      // Block scalar continues while indentation is greater than the key's.
      if (trimmed === '' || indent > blockIndent) continue;
      blockIndent = null;
    }
    const scalarOpen = /(^|\s)[|>][+-]?\d*\s*(#.*)?$/.test(trimmed);
    if (scalarOpen && !trimmed.startsWith('-')) {
      blockIndent = indent;
      continue;
    }
    // `//` is never a YAML comment introducer. It is legal *inside* a quoted
    // scalar or a URL, so only flag it where it starts a token.
    if (/^\/\//.test(trimmed)) {
      fail(file, i + 1, "`//` is not a YAML comment — use `#`. This is what broke run 47527371032.");
    }
    if (/^[^#"']*:\s+\/\//.test(trimmed)) {
      fail(file, i + 1, "value begins with `//` — if a comment was intended, use `#`.");
    }
  }
}

function checkTabs(file, text) {
  const lines = text.split('\n');
  lines.forEach((raw, i) => {
    if (/^ *\t/.test(raw)) fail(file, i + 1, 'tab character used for indentation; YAML forbids tabs as indentation.');
  });
}

function checkDuplicateTopLevelKeys(file, text) {
  const seen = new Map();
  text.split('\n').forEach((raw, i) => {
    const m = /^([A-Za-z_][\w-]*):/.exec(raw);
    if (!m) return;
    if (seen.has(m[1])) fail(file, i + 1, `duplicate top-level key \`${m[1]}\` (first at line ${seen.get(m[1])}).`);
    else seen.set(m[1], i + 1);
  });
}

function checkPins(file, text) {
  // Every `uses:` must be a full 40-hex commit SHA (optionally with a version
  // comment). Floating tags make CI non-reproducible.
  text.split('\n').forEach((raw, i) => {
    const m = /^\s*(?:-\s+)?uses:\s*(\S+)/.exec(raw);
    if (!m) return;
    const ref = m[1];
    if (ref.startsWith('./')) return; // local composite action
    const at = ref.lastIndexOf('@');
    const pin = at === -1 ? '' : ref.slice(at + 1);
    if (!/^[0-9a-f]{40}$/.test(pin)) {
      fail(file, i + 1, `\`uses: ${ref}\` is not pinned to a 40-character commit SHA.`);
    }
    if (!/#\s*v?\d/.test(raw)) notes.push(`${file}:${i + 1} — ${ref} has no version comment.`);
  });
}

function checkCiContract(file, text) {
  if (!/(^|\/)ci\.yml$/.test(file)) return;
  const lines = text.split('\n');
  const jobStart = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (jobStart === -1) {
    fail(file, 0, 'no top-level `jobs:` block.');
    return;
  }
  const jobs = [];
  const names = [];
  for (let i = jobStart + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // left the jobs block
    const jm = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jm) jobs.push(jm[1]);
    const nm = /^ {4}name:\s*(.+?)\s*$/.exec(line);
    if (nm) names.push(nm[1].replace(/^['"]|['"]$/g, ''));
  }
  for (const job of EXPECTED_JOBS) {
    if (!jobs.includes(job)) fail(file, 0, `expected job \`${job}\` is missing from ci.yml.`);
  }
  for (const job of jobs) {
    if (!EXPECTED_JOBS.includes(job)) notes.push(`${file} — job \`${job}\` is not in the documented five-job contract.`);
  }
  for (const name of EXPECTED_CHECK_NAMES) {
    if (!names.includes(name)) fail(file, 0, `check name \`${name}\` not found — branch protection references exact names.`);
  }
  if (!/^permissions:\s*$/m.test(text)) fail(file, 0, 'no top-level `permissions:` block (least privilege is required).');
}

for (const file of files) {
  if (!existsSync(file)) {
    fail(file, 0, 'file does not exist.');
    continue;
  }
  const text = readFileSync(file, 'utf8');
  checkCommentSyntax(file, text);
  checkTabs(file, text);
  checkDuplicateTopLevelKeys(file, text);
  checkPins(file, text);
  checkCiContract(file, text);
}

for (const note of notes) console.log(`  note: ${note}`);
if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} workflow problem(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ workflow check passed (${files.length} file${files.length === 1 ? '' : 's'}: ${files.join(', ')})`);
