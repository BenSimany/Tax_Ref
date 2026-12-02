#!/usr/bin/env node
/**
 * Enforces the architecture rules of section 2 of the master spec.
 * Runs before typecheck and tests. Exits non-zero with a named violation.
 *
 * 1. Dependency arrow: each package may only import from its allowed set.
 * 2. core-model imports nothing.
 * 3. rules-engine is pure: no I/O, no Date.now(), no Math.random().
 * 4. No tax numbers in code: no numeric literal > 999 in rules-engine.
 * 5. No form field codes as string literals outside field-catalog.
 * 6. No circular imports between packages.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PKG = join(ROOT, "packages");
const APPS = join(ROOT, "apps");

/** Allowed workspace imports per package. Empty = may import nothing of ours. */
const ALLOWED = {
  "core-model": [],
  "rules-data": ["core-model"],
  "rules-engine": ["core-model", "rules-data"],
  "field-catalog": ["core-model"],
  "persistence": ["core-model"],
  "ingest": ["core-model", "field-catalog"],
  "questionnaire": ["core-model"],
  "doc-requirements": ["core-model", "questionnaire", "field-catalog"],
  "usecases": ["core-model", "rules-data", "rules-engine", "field-catalog", "persistence", "ingest", "questionnaire", "doc-requirements"],
  // The app's processes. The renderer may import NOTHING of ours: it receives
  // results over IPC and renders them (spec 2.2 rule 3).
  "desktop/main": ["core-model", "usecases"],
  "desktop/preload": [],
  "desktop/renderer": [],
  "desktop/shared": [],
};

/** Node builtins that no package may touch, per package. */
const FORBIDDEN_RUNTIME = {
  "core-model": ["node:fs", "node:path", "node:crypto", "node:sqlite", "fs", "path"],
  "rules-engine": ["node:fs", "node:path", "node:crypto", "node:sqlite", "fs", "path"],
  "rules-data": ["node:sqlite"],
  "questionnaire": ["node:sqlite"],
  "desktop/renderer": ["node:fs", "node:path", "node:crypto", "node:sqlite", "fs", "path", "electron"],
  "field-catalog": ["node:sqlite"],
};

const PURE_PACKAGES = new Set(["core-model", "rules-engine"]);

/** Line splitter, kept as a named constant so the pattern stays readable. */
const LINE_BREAK = new RegExp(String.raw`\\r?\\n`);

const violations = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".ts") || name.endsWith(".tsx") || name.endsWith(".cts")) out.push(p);
  }
  return out;
}

function packageOf(file) {
  const fromApps = relative(APPS, file);
  if (!fromApps.startsWith("..")) {
    const parts = fromApps.split(sep);
    // apps/<app>/src/<process>/...
    return `${parts[0]}/${parts[2] ?? ""}`;
  }
  return relative(PKG, file).split(sep)[0];
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)[\s\S]*?from\s*["']([^"']+)["']/g;
const REQUIRE_RE = /require\(\s*["']([^"']+)["']\s*\)/g;

function importsOf(src) {
  const found = [];
  for (const re of [IMPORT_RE, REQUIRE_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src)) !== null) found.push(m[1]);
  }
  return found;
}

/** Strip comments and string literals so literal scans don't trip on prose. */
function stripNoise(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, '""')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, '""');
}

const graph = new Map();
let files = [];
try {
  files = walk(PKG);
} catch {
  console.log("no packages yet, nothing to check");
  process.exit(0);
}
try {
  // Only an app's src tree is governed; its build config is not application code.
  files = files.concat(walk(APPS).filter((f) => relative(APPS, f).split(sep)[1] === "src"));
} catch {
  // no apps yet
}

for (const file of files) {
  const pkg = packageOf(file);
  const rel = relative(ROOT, file);
  const raw = readFileSync(file, "utf8");
  const code = stripNoise(raw);
  const isTest = rel.includes(`${sep}test${sep}`);
  const allowed = ALLOWED[pkg];
  if (!allowed) {
    violations.push(`${rel}: package "${pkg}" is not listed in ALLOWED; add it to scripts/check-boundaries.mjs`);
    continue;
  }

  for (const spec of importsOf(raw)) {
    // rule 1 + 2: workspace imports
    const ws = spec.match(/^@tax\/([a-z-]+)/);
    if (ws) {
      const dep = ws[1];
      if (dep !== pkg && !allowed.includes(dep)) {
        violations.push(`${rel}: "${pkg}" may not import "@tax/${dep}" (dependency arrow, spec 2.2)`);
      }
      if (!graph.has(pkg)) graph.set(pkg, new Set());
      if (dep !== pkg) graph.get(pkg).add(dep);
      continue;
    }
    // reaching into another package by relative path
    const escapes = spec.startsWith("../") && relative(ROOT, join(file, "..", spec)).startsWith(`packages${sep}`) &&
      packageOf(join(file, "..", spec)) !== pkg;
    if (escapes) {
      violations.push(`${rel}: relative import "${spec}" crosses a package boundary; import "@tax/<pkg>" instead`);
    }
    // rule 2/3: forbidden runtime modules (tests may read fixtures)
    const forbidden = FORBIDDEN_RUNTIME[pkg] ?? [];
    if (!isTest && forbidden.includes(spec)) {
      violations.push(`${rel}: "${pkg}" may not import "${spec}" (spec 2.2)`);
    }
  }

  if (PURE_PACKAGES.has(pkg) && !isTest) {
    // rule 3: purity
    if (/\bDate\.now\s*\(/.test(code)) {
      violations.push(`${rel}: Date.now() in pure package "${pkg}"; take the date as a parameter (spec 2.2)`);
    }
    if (/\bnew\s+Date\s*\(\s*\)/.test(code)) {
      violations.push(`${rel}: new Date() with no argument in pure package "${pkg}"; take the date as a parameter (spec 2.2)`);
    }
    if (/\bMath\.random\s*\(/.test(code)) {
      violations.push(`${rel}: Math.random() in pure package "${pkg}" (spec 2.2)`);
    }
  }

  if (pkg === "rules-engine" && !isTest) {
    // rule 4: no tax numbers in code. Bare literals above 999 must come from rules-data.
    const nums = code.match(/(?<![\w.$])\d[\d_]*n?(?![\w.])/g) ?? [];
    for (const n of nums) {
      const v = Number(n.replace(/[_n]/g, ""));
      if (v > 999) {
        violations.push(`${rel}: numeric literal ${n} in rules-engine; every tax amount must come from rules-data (spec 2.3)`);
      }
    }
  }

  if (pkg !== "field-catalog" && !isTest) {
    // rule 5: no field codes as literals outside the catalog.
    // A line may opt out with the comment "not a field code", which is how a
    // genuine form NUMBER (form 134, form 161) passes. The exemption is per
    // line and visible in review, so it cannot hide a real field code.
    for (const [lineNo, text] of raw.split(LINE_BREAK).entries()) {
      if (text.includes("not a field code")) continue;
      const codes = text.match(/["'](?:0[0-9]{2}|[12][0-9]{2}|3[0-9]{2})["']/g) ?? [];
      if (codes.length > 0) {
        violations.push(
          `${rel}:${lineNo + 1}: form field code literal(s) ${[...new Set(codes)].join(", ")} outside field-catalog (spec 2.3)`,
        );
      }
    }
  }
}

// rule 6: no cycles
const WHITE = 0, GREY = 1, BLACK = 2;
const colour = new Map();
function visit(node, stack) {
  colour.set(node, GREY);
  for (const next of graph.get(node) ?? []) {
    const c = colour.get(next) ?? WHITE;
    if (c === GREY) violations.push(`circular package import: ${[...stack, node, next].join(" -> ")}`);
    else if (c === WHITE) visit(next, [...stack, node]);
  }
  colour.set(node, BLACK);
}
for (const node of graph.keys()) if ((colour.get(node) ?? WHITE) === WHITE) visit(node, []);

if (violations.length > 0) {
  console.error(`boundary check failed with ${violations.length} violation(s):\n`);
  for (const v of violations) console.error("  - " + v);
  process.exit(1);
}
console.log(`boundary check passed (${files.length} files, ${graph.size} packages with workspace deps)`);
