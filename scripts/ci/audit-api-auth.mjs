#!/usr/bin/env node
/**
 * API authorization audit (hotfix after PR #1416, 2026-12-13).
 *
 * Walks app/api/** /route.(ts|tsx|js|mjs) and classifies every route by the
 * strongest authorization it applies:
 *
 *   permission   calls a permission helper (subprocess / role / company grant,
 *                project guard, API-key client with scopes) or queries
 *                subprocess_user_company directly;
 *   machine      no user session, but a machine credential (shared secret,
 *                worker token, API key header) is compared;
 *   annotated    the file declares itself on purpose with a comment
 *                "api-auth-audit: public <reason>" or
 *                "api-auth-audit: permission <reason>" (the check lives
 *                somewhere the heuristic cannot see);
 *   session-only only checks that there is a logged-in session;
 *   none         no authorization found at all.
 *
 * "session-only" and "none" are the findings. Existing findings are listed in
 * scripts/ci/api-auth-baseline.json and do not fail the check, so only NEW
 * routes without a permission check fail the PR. When a baseline route is fixed,
 * refresh the baseline with --write-baseline so it cannot regress.
 *
 * The classification is a heuristic over the source text: a route that calls a
 * permission helper with an unusual name may be reported as session-only. In
 * that case rename the helper (verbs: can/has/check/require/guard/assert...)
 * or add the "api-auth-audit: permission <reason>" comment.
 *
 * Usage:
 *   node scripts/ci/audit-api-auth.mjs                   # check (exit 1 on new findings)
 *   node scripts/ci/audit-api-auth.mjs --write-baseline  # rewrite the baseline
 *   node scripts/ci/audit-api-auth.mjs --report          # full inventory, no failure
 *   node scripts/ci/audit-api-auth.mjs --json <file>     # also write the inventory as JSON
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const API_DIR = path.join(ROOT, 'app', 'api');
export const BASELINE_FILE = path.join(HERE, 'api-auth-baseline.json');
const ROUTE_FILE = /^route\.(ts|tsx|js|jsx|mjs)$/;

export const FINDING_KINDS = new Set(['session-only', 'none']);

// Words that, after a check verb, mean "this call decides an authorization".
const SUBJECT =
  'Access|Permission|Privilege|Admin|Role|Grant|Subprocess|Allowed|Authori[sz]|Member|Owner|' +
  'Manage|View|Read|Edit|Write|Scope|Level|Project|Company|Companies|ApiClient|Module|Dashboard|' +
  'Operator|Requester|Rights|Audit|Approve|Emit|Remove|Create|Delete|Use|See|Decide|Sign';

const PERMISSION_CALL_PATTERNS = [
  // can/has/check/require... + subject: canViewHelpdeskDashboard, hasSystemMetricsAccess, requireApiClientAdmin
  new RegExp(
    `^(?:check|has|can|require|assert|ensure|verify|authorize|userHas|userCan)[A-Z]\\w*?(?:${SUBJECT})(?:[A-Z]\\w*)?$`
  ),
  // guards and wrappers: guardProject, withAuthorization, withPermission
  /^(?:guard[A-Z]\w*|with(?:Auth|Permission|Access|Subprocess|Role)\w*)$/,
  // getters that resolve a grant: getChatAccess, getSgcAccessForUser, getRoomsLevel, getAuditScope
  /^get\w*(?:Access|Permissions?|Grants?|Level|Scope|Role|Capabilities|CompanyIds)(?:ForUser)?$/,
  // company / endpoint resolution per user: getCompanyEndpointForUser, salesEndpointForUser
  /^\w+ForUser$/,
  // misc names used in the code base
  /^(?:isAdmin\w*|checkAdminPrivileges|getCurrentUserAdminStatus|capabilitiesFor|itDashboardUser|companyOtAccess|userCanAccessCompany|getUserCompanyIds|authenticate\w*|validateApiKey\w*|verifyApiKey\w*)$/,
  // legacy Spanish names (puedeVer..., esAdministrador..., accesoA..., tienePermiso...)
  /^(?:puede[A-Z]\w*|esAdmin\w*|acceso[A-Z]\w*|tiene(?:Permiso|Acceso)\w*|permiso[A-Z]\w*|validarPermiso\w*|validarAcceso\w*)$/,
];

const DIRECT_PERMISSION_SQL = /\b(?:subprocess_user_company|subprocessUserCompany)\b/;

const SESSION_PATTERNS = [
  /\bgetServerSession\s*\(/,
  /\bgetToken\s*\(/,
  /\bauth\s*\(\s*\)/,
  /\bgetSession\w*\s*\(/,
  /\brequireSession\w*\s*\(/,
  /\bsession\??\.user\b/,
];

const MACHINE_PATTERNS = [
  /\btimingSafeEqual\b/,
  /headers\.get\(\s*['"](?:authorization|x-api-key|x-worker-token|x-cron-secret|x-webhook-secret|x-hub-signature[\w-]*|x-[\w-]*token)['"]\s*\)/i,
];

const ANNOTATION = /api-auth-audit:\s*(public|permission)\b\s*(.*)/i;

/** Removes block and line comments (keeps strings; good enough for a heuristic). */
export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

export function isPermissionCallName(name) {
  return PERMISSION_CALL_PATTERNS.some((re) => re.test(name));
}

// A user session outranks a machine credential: a route with a session and no
// permission check is still a finding.
const RANK = { none: 0, machine: 1, session: 2, permission: 3 };
const MAX_DEPTH = 4;
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];

/** Checks that apply to a piece of code on its own (no import following). */
function directSignal(code) {
  if (DIRECT_PERMISSION_SQL.test(code)) return { level: 'permission', evidence: 'subprocess_user_company' };
  const permissionCalls = [...calledNames(code)].filter(isPermissionCallName).sort();
  if (permissionCalls.length > 0) return { level: 'permission', evidence: permissionCalls.slice(0, 3).join(', ') };
  if (SESSION_PATTERNS.some((re) => re.test(code))) return { level: 'session', evidence: 'session' };
  if (MACHINE_PATTERNS.some((re) => re.test(code))) return { level: 'machine', evidence: 'credential in request header' };
  return { level: 'none', evidence: '' };
}

function calledNames(code) {
  const names = new Set();
  for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) names.add(m[1]);
  // Generic calls: name<Type>(...)
  for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)<[^<>()\n]*>\(/g)) names.add(m[1]);
  return names;
}

/** import { a, b as c } from 'x'; import d from 'x'; import * as ns from 'x' -> Map(localName -> { spec, name }) */
export function parseImports(code) {
  const map = new Map();
  for (const m of code.matchAll(/import\s+(?!type\b)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    const clause = m[1];
    const spec = m[2];
    const named = clause.match(/\{([\s\S]*?)\}/);
    if (named) {
      for (const part of named[1].split(',')) {
        const t = part.trim().replace(/^type\s+/, '');
        if (!t) continue;
        const [orig, alias] = t.split(/\s+as\s+/).map((x) => x.trim());
        map.set(alias || orig, { spec, name: orig });
      }
    }
    const def = clause.replace(/\{[\s\S]*?\}/, '').replace(/,/g, ' ').trim();
    if (def && !def.startsWith('*')) map.set(def.split(/\s+/)[0], { spec, name: 'default' });
  }
  return map;
}

/** Source text of a top-level function/const named `name` (until the next top-level declaration). */
export function extractDeclaration(code, name) {
  const escaped = name.replace(/\$/g, '\\$');
  const decl =
    name === 'default'
      ? /(^|\n)export\s+default\s/
      : new RegExp(
          `(^|\\n)(?:export\\s+)?(?:async\\s+)?(?:function\\s*\\*?\\s*${escaped}\\b|(?:const|let|var)\\s+${escaped}\\b)`
        );
  const m = decl.exec(code);
  if (!m) return null;
  const from = m.index + m[1].length;
  const rest = code.slice(from + 1);
  const next = rest.search(/\n(?:export\s|async\s+function\s|function\s|const\s|let\s|class\s)/);
  return next === -1 ? code.slice(from) : code.slice(from, from + 1 + next);
}

function resolveModule(spec, fromFile, root) {
  let base;
  if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec);
  else if (spec.startsWith('@/')) base = path.join(root, spec.slice(2));
  else return null;
  const candidates = [base, ...CODE_EXTENSIONS.map((e) => base + e), ...CODE_EXTENSIONS.map((e) => path.join(base, 'index' + e))];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile() && CODE_EXTENSIONS.includes(path.extname(c))) return c;
  }
  return null;
}

/**
 * Follows the helpers a route calls (local functions and imports from the repo,
 * up to MAX_DEPTH levels) and returns the strongest authorization found.
 */
function makeAnalyzer(root) {
  const fileCache = new Map();
  const readCode = (file) => {
    if (!fileCache.has(file)) fileCache.set(file, stripComments(readFileSync(file, 'utf8')));
    return fileCache.get(file);
  };

  function analyze(code, file, depth, visited) {
    let best = directSignal(code);
    if (best.level === 'permission' || depth >= MAX_DEPTH || !file) return best;

    const fileCode = readCode(file);
    const imports = parseImports(fileCode);
    for (const name of calledNames(code)) {
      let target = null;
      if (imports.has(name)) {
        const { spec, name: exported } = imports.get(name);
        const resolved = resolveModule(spec, file, root);
        if (resolved) target = { file: resolved, name: exported };
      } else if (depth > 0 || code !== fileCode) {
        target = { file, name };
      } else {
        target = { file, name, local: true };
      }
      if (!target) continue;
      const key = `${target.file}#${target.name}`;
      if (visited.has(key)) continue;
      visited.add(key);

      let targetCode = readCode(target.file);
      let body = extractDeclaration(targetCode, target.name);
      if (!body) {
        // export { name } from './x'  /  export * from './x'
        const re = new RegExp(`export\\s*\\{[^}]*\\b${target.name.replace(/\$/g, '\\$')}\\b[^}]*\\}\\s*from\\s*['"]([^'"]+)['"]`);
        const reexport = targetCode.match(re);
        const resolved = reexport && resolveModule(reexport[1], target.file, root);
        if (!resolved) continue;
        targetCode = readCode(resolved);
        body = extractDeclaration(targetCode, target.name);
        if (!body) continue;
        target = { file: resolved, name: target.name };
      }
      if (target.local && target.file === file && body.length >= code.length) continue;
      const found = analyze(body, target.file, depth + 1, visited);
      if (RANK[found.level] > RANK[best.level]) {
        best = { level: found.level, evidence: found.level === 'permission' ? `${name} -> ${found.evidence}` : found.evidence };
        if (best.level === 'permission') return best;
      }
    }
    return best;
  }
  return analyze;
}

const LEVEL_TO_KIND = { permission: 'permission', machine: 'machine', session: 'session-only', none: 'none' };

/**
 * Classifies one route source. Returns { kind, evidence }.
 * With `file` (and `root`), helpers imported from the repo are followed.
 */
export function classifyRouteSource(source, file = null, root = ROOT) {
  const annotation = source.match(ANNOTATION);
  if (annotation) {
    return { kind: 'annotated', evidence: `${annotation[1].toLowerCase()}: ${annotation[2].trim()}`.trim() };
  }
  const code = stripComments(source);
  const analyze = makeAnalyzer(root);
  const { level, evidence } = file ? analyze(code, file, 0, new Set()) : directSignal(code);
  return { kind: LEVEL_TO_KIND[level], evidence };
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '__tests__') continue;
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (ROUTE_FILE.test(entry)) out.push(full);
  }
  return out;
}

/** API prefixes that middleware.ts already closes to anonymous callers (SESSION_API_PREFIXES). */
function readMiddlewareSessionPrefixes(root) {
  const file = path.join(root, 'middleware.ts');
  if (!existsSync(file)) return [];
  const m = readFileSync(file, 'utf8').match(/SESSION_API_PREFIXES\s*=\s*\[([^\]]*)\]/);
  if (!m) return [];
  return [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
}

/** Route id = path of the file relative to the repo root, with forward slashes. */
export function auditRoutes(apiDir = API_DIR, root = ROOT) {
  if (!existsSync(apiDir)) return [];
  const middlewarePrefixes = readMiddlewareSessionPrefixes(root);
  return walk(apiDir)
    .map((file) => {
      const id = path.relative(root, file).split(path.sep).join('/');
      let { kind, evidence } = classifyRouteSource(readFileSync(file, 'utf8'), file, root);
      const urlPath = '/' + id.replace(/^app\//, '').replace(/\/route\.\w+$/, '');
      if (kind === 'none' && middlewarePrefixes.some((p) => urlPath === p || urlPath.startsWith(`${p}/`))) {
        kind = 'session-only';
        evidence = 'session in middleware.ts';
      }
      return { route: id, kind, evidence };
    })
    .sort((a, b) => a.route.localeCompare(b.route));
}

export function readBaseline(file = BASELINE_FILE) {
  if (!existsSync(file)) return new Map();
  const data = JSON.parse(readFileSync(file, 'utf8'));
  return new Map((data.routes ?? []).map((r) => [r.route, r.kind]));
}

export function compareWithBaseline(results, baseline) {
  const findings = results.filter((r) => FINDING_KINDS.has(r.kind));
  const newFindings = findings.filter((r) => !baseline.has(r.route));
  const findingIds = new Set(findings.map((r) => r.route));
  const fixed = [...baseline.keys()].filter((id) => !findingIds.has(id)).sort();
  return { findings, newFindings, fixed };
}

function summary(results) {
  const counts = {};
  for (const r of results) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  return counts;
}

function writeBaseline(results, file = BASELINE_FILE) {
  const findings = results.filter((r) => FINDING_KINDS.has(r.kind));
  const data = {
    description:
      'API routes without a permission check (session-only or none) accepted when the audit was introduced. ' +
      'New routes must not be added here by hand: add a permission check instead. ' +
      'Generated by: node scripts/ci/audit-api-auth.mjs --write-baseline',
    total: findings.length,
    routes: findings.map(({ route, kind }) => ({ route, kind })),
  };
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return findings.length;
}

function main(argv) {
  const args = new Set(argv);
  const jsonIdx = argv.indexOf('--json');
  const results = auditRoutes();
  const counts = summary(results);

  if (jsonIdx !== -1 && argv[jsonIdx + 1]) {
    writeFileSync(argv[jsonIdx + 1], `${JSON.stringify({ counts, routes: results }, null, 2)}\n`);
  }

  if (args.has('--write-baseline')) {
    const n = writeBaseline(results);
    console.log(`Baseline written: ${n} routes without a permission check (${results.length} routes in total).`);
    return 0;
  }

  console.log(`API routes: ${results.length}  ${JSON.stringify(counts)}`);

  if (args.has('--report')) {
    for (const r of results.filter((x) => FINDING_KINDS.has(x.kind))) {
      console.log(`${r.kind.padEnd(13)} ${r.route}`);
    }
    return 0;
  }

  const { findings, newFindings, fixed } = compareWithBaseline(results, readBaseline());
  console.log(`Routes without a permission check: ${findings.length} (baseline: ${findings.length - newFindings.length} known).`);

  if (fixed.length > 0) {
    console.log(`\nBaseline routes that now pass (refresh with --write-baseline):`);
    for (const id of fixed) console.log(`  ${id}`);
  }

  if (newFindings.length > 0) {
    console.error(`\nNEW API routes without a permission check (${newFindings.length}):`);
    for (const r of newFindings) console.error(`  [${r.kind}] ${r.route}`);
    console.error(
      '\nEvery new API route must check the user permission (subprocess / role / company), not only the session.' +
        '\nReuse the access helper of the module (lib/<module>/access.ts) and answer 403 without permission.' +
        '\nIf the route is public on purpose, add the comment: // api-auth-audit: public <reason>'
    );
    return 1;
  }

  console.log('OK: no new API routes without a permission check.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
