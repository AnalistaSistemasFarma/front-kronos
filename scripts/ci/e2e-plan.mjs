#!/usr/bin/env node
/**
 * Which e2e specs does this pull request need?
 *
 *   node scripts/ci/e2e-plan.mjs [file with the changed paths, one per line]
 *
 * Prints `specs=` (paths for Playwright; empty = all of them), `shards=` (JSON list for the matrix)
 * `groups=` (JSON: shard -> its spec files, spread by measured duration) and `run=` (false = build
 * only) in $GITHUB_OUTPUT format, and the reason on stderr.
 *
 * Pull requests to `testing` only. Without a list (push, pull request to `main`, any error) the
 * answer is always the full suite. How it decides:
 *   - a changed file that no spec could cover (docs, MCP, bridge, manual SQL, unit tests) is ignored;
 *   - for each spec it follows the imports of the pages it opens, with their layouts, and of the spec
 *     itself; the spec is needed when a changed file is there, or when it names a changed API route;
 *   - any other file that is not a known source file (configuration, dependencies...) = full suite.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FULL_SHARDS = 7;
// Seconds of test work in one shard; the full suite was about 1,500 when it was measured.
const WORK_PER_SHARD = 220;

const IGNORED = [
  /^(docs|mcp|puente-hilos|analytics|deploy|emails|prisma\/manual|scripts\/(preview|bluegreen|sgc|evidencia|geoip)|tests|\.claude|\.agents|\.vscode)\//,
  /(^|\/)__tests__\//,
  /\.test\.(ts|tsx|mts)$/,
  /\.md$/,
  /^\.(gitignore|graphifyignore|env\.example)$/,
];
const SOURCE = /^(app|components|lib|hooks|types|e2e)\//;
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css'];
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+|@import\s+)['"]([^'"]+)['"]/g;
const ROUTE = /['"`](\/[A-Za-z0-9_\-./]*)(\$\{)?/g;

function listFiles(root, dir) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    return e.isDirectory() ? listFiles(root, rel) : [rel];
  });
}

function importsOf(root, cache) {
  const isFile = (f) => {
    const s = fs.statSync(path.join(root, f), { throwIfNoEntry: false });
    return Boolean(s?.isFile());
  };
  return (file) => {
    if (cache.has(file)) return cache.get(file);
    const found = new Set();
    cache.set(file, found);
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|css)$/.test(file) || !isFile(file)) return found;
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const [, spec] of text.matchAll(IMPORT)) {
      let base = null;
      if (spec.startsWith('@/')) base = spec.slice(2);
      else if (spec.startsWith('.')) base = path.posix.join(path.posix.dirname(file), spec);
      if (!base) continue;
      const options = [base, ...EXTENSIONS.map((x) => base + x), ...EXTENSIONS.map((x) => `${base}/index${x}`)];
      const hit = options.find(isFile);
      // An unresolved import keeps every candidate: the pull request may have deleted the file.
      if (hit) found.add(hit);
      else options.forEach((o) => found.add(o));
    }
    return found;
  };
}

function closure(starts, imports) {
  const seen = new Set();
  const queue = [...starts];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...imports(file));
  }
  return seen;
}

/** `app/(hub)/process/chat/page.tsx` -> ['process', 'chat'] */
export function routeSegments(pageFile) {
  return path.posix.dirname(pageFile).split('/').slice(1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith('@'));
}

function matches(route, pattern) {
  const parts = route.split('/').filter(Boolean);
  for (let i = 0; i < pattern.length; i++) {
    if (/^\[{1,2}\.\.\./.test(pattern[i])) return true;
    if (parts[i] === undefined) return false;
    if (!/^\[.*\]$/.test(pattern[i]) && pattern[i] !== parts[i]) return false;
  }
  return parts.length === pattern.length;
}

function specialFiles(page, all) {
  const files = [];
  for (let dir = path.posix.dirname(page); dir !== '.'; dir = path.posix.dirname(dir)) {
    for (const name of ['layout', 'template', 'loading', 'error', 'not-found', 'default']) {
      for (const x of ['.tsx', '.jsx', '.ts', '.js']) if (all.has(`${dir}/${name}${x}`)) files.push(`${dir}/${name}${x}`);
    }
  }
  return files;
}

/** Spec files of the "publico" project of playwright.config.ts, the only one that runs without a test user. */
export function publicSpecs(root) {
  return listFiles(root, 'e2e').filter((f) => /\.spec\.ts$/.test(f) && !/\.(session|firma|movil)\.spec\.ts$/.test(f));
}

/** Seconds of each spec; a spec that was never measured counts as the average one. */
export function weigh(specs, durations) {
  const known = Object.values(durations);
  const average = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  return new Map(specs.map((s) => [s, durations[s] ?? average]));
}

/** Longest first, always to the shard with the least work. Every spec goes to exactly one shard. */
export function spread(specs, count, durations) {
  const weights = weigh(specs, durations);
  const groups = Array.from({ length: count }, () => ({ work: 0, specs: [] }));
  for (const spec of [...specs].sort((a, b) => weights.get(b) - weights.get(a) || a.localeCompare(b))) {
    const target = groups.reduce((least, g) => (g.work < least.work ? g : least));
    target.work += weights.get(spec);
    target.specs.push(spec);
  }
  return Object.fromEntries(groups.map((g, i) => [i + 1, g.specs.join(' ')]));
}

export function planE2e({ root, changed, durations = {} }) {
  const numbers = (count) => Array.from({ length: count }, (_, i) => i + 1);
  const everything = (reason) => {
    const files = publicSpecs(root);
    // Without enough files there are no groups, and Playwright splits the suite itself.
    const groups = files.length >= FULL_SHARDS ? spread(files, FULL_SHARDS, durations) : {};
    return { run: true, specs: [], groups, shards: numbers(FULL_SHARDS), reason };
  };
  if (!changed?.length) return everything('no list of changed files');
  const relevant = changed.filter((f) => !IGNORED.some((r) => r.test(f)));
  if (!relevant.length) return { run: false, specs: [], groups: {}, shards: [1], reason: 'no changed file reaches a screen' };
  const unknown = relevant.filter((f) => !SOURCE.test(f));
  if (unknown.length) return everything(`shared or unknown file: ${unknown.slice(0, 5).join(', ')}`);

  const appFiles = listFiles(root, 'app');
  const all = new Set(appFiles);
  const pages = appFiles.filter((f) => /\/page\.(tsx|jsx|ts|js)$/.test(f)).map((file) => ({ file, pattern: routeSegments(file) }));
  const specs = publicSpecs(root);
  if (!specs.length || !pages.length) return everything('no specs or pages found');

  const imports = importsOf(root, new Map());
  const changedSet = new Set(relevant);
  const changedApis = relevant.filter((f) => /^app\/api\/.*\/route\.(ts|js)$/.test(f)).map((f) => ['api', ...routeSegments(f).slice(1)]);
  const needed = specs.filter((spec) => {
    const own = closure([spec], imports);
    const routes = new Set();
    for (const f of own) {
      if (!f.startsWith('e2e/')) continue;
      const s = fs.statSync(path.join(root, f), { throwIfNoEntry: false });
      if (!s?.isFile()) continue;
      for (const [, r, dynamic] of fs.readFileSync(path.join(root, f), 'utf8').matchAll(ROUTE)) {
        // `/orders/${id}` opens /orders/[id], not /orders.
        if (dynamic && r.endsWith('/')) routes.add(`${r}x`);
        else routes.add(r.replace(/\/+$/, '') || '/');
      }
    }
    const opened = pages.filter((p) => [...routes].some((r) => !r.startsWith('/api') && matches(r, p.pattern)));
    // A spec whose screens are not recognised is never left out.
    if (!opened.length) return true;
    if (changedApis.some((api) => [...routes].some((r) => r.startsWith('/api') && (matches(r, api) || `/${api.join('/')}`.startsWith(`${r}/`))))) return true;
    const reach = closure([...own, ...opened.flatMap((p) => [p.file, ...specialFiles(p.file, all)])], imports);
    return [...changedSet].some((f) => reach.has(f));
  });
  if (!needed.length) return { run: false, specs: [], groups: {}, shards: [1], reason: 'no spec opens a screen that uses the changed files' };
  if (needed.length === specs.length) return everything('the change reaches every spec');
  const work = [...weigh(needed, durations).values()].reduce((a, b) => a + b, 0);
  const count = Math.min(FULL_SHARDS, needed.length, Math.max(1, Math.ceil(work / WORK_PER_SHARD)));
  return { run: true, specs: needed, groups: spread(needed, count, durations), shards: numbers(count), reason: `${needed.length} of ${specs.length} specs: ${needed.join(', ')}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let plan;
  let durations = {};
  try {
    durations = JSON.parse(fs.readFileSync(new URL('./e2e-durations.json', import.meta.url), 'utf8'));
  } catch (error) {
    console.error(`[e2e-plan] no measured durations: ${error.message}`);
  }
  try {
    const list = process.argv[2];
    const changed = list && fs.existsSync(list) ? fs.readFileSync(list, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : [];
    plan = planE2e({ root: process.cwd(), changed, durations });
  } catch (error) {
    plan = planE2e({ root: process.cwd(), changed: [], durations });
    plan.reason = `full suite, the plan failed: ${error.message}`;
  }
  console.error(`[e2e-plan] ${plan.reason}`);
  console.log(`run=${plan.run}\nspecs=${plan.specs.join(' ')}\nshards=${JSON.stringify(plan.shards)}\ngroups=${JSON.stringify(plan.groups)}\ntotal=${plan.shards.length}`);
}
