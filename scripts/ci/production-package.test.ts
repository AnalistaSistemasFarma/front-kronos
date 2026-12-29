import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildEnvironment } from '../bluegreen/package/build-package.mjs';
import { decide } from '../bluegreen/package/wait-package.mjs';

const ROOT = path.resolve(__dirname, '..', '..');
const { MARKERS, MUST_BE_EMPTY, fillMarkers, findProblems, parseEnv, sha256 } = createRequire(import.meta.url)('../bluegreen/package/server-env.cjs');
// Through require: the package comes without types.
const { load } = createRequire(import.meta.url)('js-yaml');
const HEAD = 'a'.repeat(40);
const HASH = 'b'.repeat(64);

type Step = { name?: string; if?: string; run?: string; env?: Record<string, string> };
type Job = { if?: string; needs?: string | string[]; steps: Step[] };
const source = readFileSync(path.join(ROOT, '.github/workflows/main.yml'), 'utf8');
const jobs = (load(source) as { jobs: Record<string, Job> }).jobs;

/** Evaluates a workflow condition: enough for the operators that main.yml uses. */
function evaluate(condition: string | undefined, context: Record<string, string>): boolean {
  if (!condition) return true;
  const code = condition
    .replace('${{', '')
    .replace('}}', '')
    .replace(/'[^']*'|[a-z][\w.]*(?:\(\))?/gi, (token) => {
      if (token.startsWith("'")) return token;
      if (token.endsWith('()')) return token === 'always()' ? 'true' : 'false';
      return JSON.stringify(context[token] ?? '');
    });
  return Boolean(new Function(`return (${code});`)());
}
const ROUTE_SKIPPED = { 'needs.package.result': 'skipped' };
const ROUTE_PACKAGE = { 'needs.package.result': 'success', 'needs.package.outputs.superseded': 'false' };
const stepsThatRun = (job: string, context: Record<string, string>) => jobs[job].steps.filter((s) => evaluate(s.if, context)).map((s) => s.name);

describe('main.yml: route of the build', () => {
  it.each([
    ['push, no variable', { 'github.event_name': 'push' }, false],
    ['push, variable server', { 'github.event_name': 'push', 'vars.PRODUCTION_BUILD_SOURCE': 'server' }, false],
    ['push, variable package', { 'github.event_name': 'push', 'vars.PRODUCTION_BUILD_SOURCE': 'package' }, true],
    ['by hand, default, no variable', { 'github.event_name': 'workflow_dispatch', 'inputs.build_source': 'default' }, false],
    ['by hand, default, variable package', { 'github.event_name': 'workflow_dispatch', 'inputs.build_source': 'default', 'vars.PRODUCTION_BUILD_SOURCE': 'package' }, true],
    ['by hand, server wins over the variable', { 'github.event_name': 'workflow_dispatch', 'inputs.build_source': 'server', 'vars.PRODUCTION_BUILD_SOURCE': 'package' }, false],
    ['by hand, package', { 'github.event_name': 'workflow_dispatch', 'inputs.build_source': 'package' }, true],
  ])('%s', (_name, context, expected) => {
    expect(evaluate(jobs.package.if, context)).toBe(expected);
  });

  it('runs the same steps in the same order as before in the server route', () => {
    expect(evaluate(jobs.build.if, ROUTE_SKIPPED)).toBe(true);
    expect(stepsThatRun('build', { ...ROUTE_SKIPPED, 'steps.resolve.outputs.skip': 'false', 'steps.changes.outputs.schema': '1' })).toEqual([
      'Resolver color inactivo y commit',
      'Actualizar codigo de la carpeta inactiva y detectar cambios',
      'Instalar, generar Prisma y compilar (front + MCP) en la carpeta inactiva',
      '(Solo si cambia prisma/) verificar que la BD ya tiene el esquema nuevo',
      'Verificar que la BD tiene las tablas y columnas que el codigo usa sin Prisma (siempre)',
    ]);
    expect(evaluate(jobs.switch.if, { ...ROUTE_SKIPPED, 'needs.build.result': 'success', 'needs.build.outputs.skip': 'false' })).toBe(true);
    expect(stepsThatRun('switch', ROUTE_SKIPPED)).toEqual([
      'Arrancar color nuevo, smoke test, cambiar el proxy y retirar el viejo',
      'Respaldo - pagina de mantenimiento solo si :3003 no responde',
      'Resumen',
    ]);
  });

  it('checks the package before the inactive folder changes, and never compiles in the package route', () => {
    expect(evaluate(jobs.build.if, ROUTE_PACKAGE)).toBe(true);
    expect(stepsThatRun('build', { ...ROUTE_PACKAGE, 'steps.resolve.outputs.skip': 'false' })).toEqual([
      'Resolver color inactivo y commit',
      '(Package route) check package, settings, dependencies and pending SQL',
      'Actualizar codigo de la carpeta inactiva y detectar cambios',
      '(Package route) install the package in the inactive folder',
      'Verificar que la BD tiene las tablas y columnas que el codigo usa sin Prisma (siempre)',
    ]);
  });

  it('stops when the package fails, is cancelled or is old, and never switches without a good build', () => {
    for (const result of ['failure', 'cancelled']) expect(evaluate(jobs.build.if, { 'needs.package.result': result })).toBe(false);
    expect(evaluate(jobs.build.if, { 'needs.package.result': 'success', 'needs.package.outputs.superseded': 'true' })).toBe(false);
    for (const result of ['failure', 'cancelled', 'skipped']) expect(evaluate(jobs.switch.if, { 'needs.build.result': result })).toBe(false);
    expect(evaluate(jobs.switch.if, { 'needs.build.result': 'success', 'needs.build.outputs.skip': 'true' })).toBe(false);
  });

  it('gives no value of GitHub to PowerShell except through the environment', () => {
    const steps = [...jobs.build.steps, ...jobs.switch.steps].filter((s) => s.name?.startsWith('(Package route)'));
    expect(steps).toHaveLength(3);
    for (const s of steps) expect(s.run).not.toContain('${{');
  });
});

describe('wait-package', () => {
  const status = (state: string, description = '', login = 'builder') => ({ context: 'production-package', state, description, creator: { login } });
  const base = { event: 'push', ref: 'refs/heads/main', runSha: HEAD, headSha: HEAD, statuses: [] as unknown[], publisher: 'Builder', minutes: 0 };
  const ready = status('success', `Package ready. SHA-256 ${HASH}`);

  it('accepts the package of the head of main from the expected account', () => {
    expect(decide({ ...base, statuses: [ready, status('pending')] })).toEqual({ action: 'ready', sha256: HASH });
  });
  it('does not see a status of another account or of another context', () => {
    const others = [status('success', `Package ready. SHA-256 ${'c'.repeat(64)}`, 'other'), { ...ready, context: 'ci' }];
    expect(decide({ ...base, statuses: others })).toEqual({ action: 'wait' });
    expect(decide({ ...base, statuses: [...others, ready] })).toEqual({ action: 'ready', sha256: HASH });
  });
  it('lets the newer run work after two merges in a row', () => {
    expect(decide({ ...base, headSha: 'd'.repeat(40), statuses: [ready] }).action).toBe('superseded');
    expect(decide({ ...base, event: 'workflow_dispatch', headSha: 'd'.repeat(40), statuses: [ready] }).action).toBe('stop');
  });
  it('waits while the computer works and stops when it does not answer', () => {
    expect(decide({ ...base, minutes: 9 }).action).toBe('wait');
    expect(decide({ ...base, minutes: 10 }).action).toBe('stop');
    expect(decide({ ...base, minutes: 44, statuses: [status('pending')] }).action).toBe('wait');
    expect(decide({ ...base, minutes: 45, statuses: [status('pending')] }).action).toBe('stop');
  });
  it('stops on a failure, a status without a hash, another branch or no expected account', () => {
    expect(decide({ ...base, statuses: [status('failure', 'The build failed.'), ready] })).toEqual({ action: 'stop', reason: 'There is no package. The build failed.' });
    expect(decide({ ...base, statuses: [status('success', 'Package ready.')] }).action).toBe('stop');
    expect(decide({ ...base, ref: 'refs/heads/other', statuses: [ready] }).action).toBe('stop');
    expect(decide({ ...base, publisher: '', statuses: [ready] }).action).toBe('stop');
  });
});

describe('settings of the server and of the package', () => {
  const privateValues = Object.fromEntries((Object.values(MARKERS) as string[]).map((n) => [n, `value of ${n}`]));
  const env = { ...privateValues, NEXT_PUBLIC_FLAG: 'true' };
  const manifest = { publicVariables: { NEXT_PUBLIC_FLAG: sha256('true') }, dbconfigSha256: 'x' };

  it('has a marker for every value that next.config.ts inlines', () => {
    const block = /^ {2}env: \{\n([\s\S]*?)^ {2}\},/m.exec(readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8'))?.[1] ?? '';
    const names = [...block.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual([...(Object.values(MARKERS) as string[]), ...MUST_BE_EMPTY, 'APP_BUILD_ID'].sort());
  });
  it('accepts the same settings', () => {
    expect(findProblems(manifest, env, 'x')).toEqual([]);
  });
  it.each([
    ['a changed public value', { ...env, NEXT_PUBLIC_FLAG: 'false' }, 'x'],
    ['a new public variable', { ...env, NEXT_PUBLIC_OTHER: '1' }, 'x'],
    ['a public variable that is gone', privateValues, 'x'],
    ['a missing private value', { ...env, MICROSOFTCLIENTID: '' }, 'x'],
    ['a private value that breaks the code', { ...env, MICROSOFTCLIENTID: 'a"b' }, 'x'],
    ['a value that the package cannot carry', { ...env, ONEDRIVE_ROOT_FOLDER: 'folder' }, 'x'],
    ['another dbconfig.js', env, 'y'],
  ])('refuses %s and does not print the value', (_name, values, hash) => {
    const problems = findProblems(manifest, values, hash);
    expect(problems).toHaveLength(1);
    expect(problems[0]).not.toMatch(/false|a"b|value of/);
  });
  it('reads quotes, comments and Windows line endings', () => {
    expect(parseEnv('﻿A="1"\r\n# B=2\r\nC = \'x=y\'\r\n')).toEqual({ A: '1', C: 'x=y' });
  });
  it('writes the values in place of the markers and finds an unknown marker', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'markers-'));
    mkdirSync(path.join(dir, 'server'));
    writeFileSync(path.join(dir, 'server', 'a.js'), Object.keys(MARKERS).map((m) => `"${m}"`).join(';'));
    expect(fillMarkers(dir, env).problems).toEqual([]);
    expect(readFileSync(path.join(dir, 'server', 'a.js'), 'utf8')).toBe(Object.values(MARKERS).map((n) => `"${(env as Record<string, string>)[n as string]}"`).join(';'));
    writeFileSync(path.join(dir, 'b.js'), '"zzmark-other"');
    expect(fillMarkers(dir, env).problems).toContain('unknown marker in b.js');
  });
  it('builds only with public values and markers', () => {
    const built = buildEnvironment({ PATH: '/bin', GH_TOKEN: 'inherited-1', DATABASE_URL: 'inherited-2' }, { NEXT_PUBLIC_FLAG: 'true' }, HEAD) as Record<string, string>;
    expect(JSON.stringify(built)).not.toMatch(/inherited/);
    expect(built).toMatchObject({ PATH: '/bin', NEXT_PUBLIC_FLAG: 'true', MICROSOFTCLIENTID: 'zzmark-clientid', GITHUB_SHA: HEAD });
    expect(() => buildEnvironment({}, { DATABASE_URL: 'x' }, HEAD)).toThrow('other names');
  });
});

describe('make-package.py', () => {
  const script = path.join(ROOT, 'scripts/bluegreen/package/make-package.py');
  const build = (files: Record<string, string>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'package-'));
    for (const [name, text] of Object.entries({ '.next/BUILD_ID': 'x', 'mcp/dist/server.js': '', ...files })) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    return { zip: path.join(dir, 'out.zip'), run: spawnSync('python3', [script, dir, path.join(dir, 'out.zip')], { encoding: 'utf8' }) };
  };
  const list = (zip: string) => JSON.parse(execFileSync('python3', ['-c', 'import json,sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))', zip], { encoding: 'utf8' }));

  it('leaves the cache out and gives Windows names to files and references', () => {
    const { zip, run } = build({
      '.next/cache/big': 'x',
      '.next/server/chunks/[externals]_node:crypto_1a2b3c4d._.js': '',
      '.next/server/page.js': 'load("server/chunks/[externals]_node:crypto_1a2b3c4d._.js")',
    });
    expect(run.stderr).toBe('');
    expect(list(zip)).toEqual({
      '.next/BUILD_ID': 'x',
      '.next/server/chunks/[externals]_node_crypto_1a2b3c4d._.js': '',
      '.next/server/page.js': 'load("server/chunks/[externals]_node_crypto_1a2b3c4d._.js")',
      'mcp/dist/server.js': '',
    });
  });
  it.each([
    ['a name that Windows rejects', { '.next/server/a:b.js': '' }, 'not valid on Windows'],
    ['a reserved name', { '.next/server/aux.js': '' }, 'reserved Windows name'],
    ['a path that is too long', { [`.next/${'d'.repeat(90)}/${'f'.repeat(90)}.js`]: '' }, 'path too long'],
    ['a reference to a missing file', { '.next/server/p.js': '"server/chunks/[externals]_node_fs_1a2b3c4d._.js"' }, 'references without a file'],
  ])('stops on %s', (_name, files, message) => {
    const { run } = build(files);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(message);
  });
});
