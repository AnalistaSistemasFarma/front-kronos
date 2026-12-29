#!/usr/bin/env node
/**
 * Builds the production package of ONE commit, outside the production server.
 *
 *   node scripts/bluegreen/package/build-package.mjs --out <folder> --public-env <file> [--started <ISO time>]
 *
 * Run it in a clean checkout of the commit, with dependencies and dbconfig.js in place. It writes
 * <out>/<sha>.zip and then <out>/<sha>.json (the manifest). The source maps of this package and of the
 * previous one stay in <out>/<sha>.maps.zip: they are never copied to a server. It installs nothing, copies nothing to a
 * server and needs no private value: see server-env.cjs.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const { MARKERS, parseEnv, sha256, textHash } = createRequire(import.meta.url)('./server-env.cjs');

/** Environment of the build: nothing is inherited except what a program needs to run. */
export function buildEnvironment(base, publicVariables, sha) {
  const wrong = Object.keys(publicVariables).filter((n) => !n.startsWith('NEXT_PUBLIC_'));
  if (wrong.length) throw new Error(`the public file has other names: ${wrong.join(', ')}`);
  const env = {};
  for (const name of ['PATH', 'HOME', 'LANG', 'TMPDIR']) if (base[name]) env[name] = base[name];
  return {
    ...env,
    ...publicVariables,
    ...Object.fromEntries(Object.entries(MARKERS).map(([marker, name]) => [name, marker])),
    // Read when a module loads, never inlined: a marker here would stop the installation.
    DATABASE_URL: 'sqlserver://zzmark-database.invalid:1433;database=x;user=x;password=x',
    SAPSENDSQL_SERVER: 'zzmark-sqlserver.invalid',
    SAPSENDSQL_BD: 'zzmark-sqlname',
    SAPSENDSQL_USER: 'zzmark-sqluser',
    SAPSENDSQL_PASS: 'zzmark-sqlpass',
    NEXTAUTH_SECRET: 'zzmark-authsecret',
    SCHEDULER_DISABLED: 'true',
    GITHUB_SHA: sha,
    CI: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    CHECKPOINT_DISABLE: '1',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
    // Next.js takes its number of workers from here; the other two limit Turbopack.
    CIRCLE_NODE_TOTAL: '4',
    TOKIO_WORKER_THREADS: '4',
    RAYON_NUM_THREADS: '4',
    NODE_OPTIONS: '--max-old-space-size=6144',
  };
}

function fileHash(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', (d) => hash.update(d)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

/** Source maps that are too old: only the newest ones stay. */
export function oldMaps(files, keep = 2) {
  return files
    .filter((f) => /^[0-9a-f]{40}\.maps\.zip$/.test(f.name))
    .sort((a, b) => b.time - a.time)
    .slice(keep)
    .map((f) => f.name);
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, 'public-env': { type: 'string' }, started: { type: 'string' } } });
  if (!values.out || !values['public-env']) throw new Error('--out and --public-env are required');
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const sha = git('rev-parse', 'HEAD');
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('HEAD is not a commit');
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('tracked files have changes: the package would not be the commit');
  const dbconfig = path.join(ROOT, 'dbconfig.js');
  if (!existsSync(dbconfig)) throw new Error('dbconfig.js is missing');

  const startedAt = values.started ?? new Date().toISOString();
  const publicVariables = parseEnv(readFileSync(values['public-env'], 'utf8'));
  const env = buildEnvironment(process.env, publicVariables, sha);
  const run = (label, command, args, cwd = ROOT) => {
    console.log(`[${new Date().toISOString()}] ${label}`);
    execFileSync(command, args, { cwd, env, stdio: 'inherit' });
  };
  // Old output never enters a package: a file of another commit would travel with it.
  for (const dir of ['.next', 'mcp/dist']) rmSync(path.join(ROOT, dir), { recursive: true, force: true });
  run('prisma generate', 'npx', ['--no-install', 'prisma', 'generate']);
  run('next build', 'npm', ['run', 'build']);
  run('mcp build', 'npm', ['run', 'build'], path.join(ROOT, 'mcp'));
  const buildId = readFileSync(path.join(ROOT, '.next', 'BUILD_ID'), 'utf8').trim();
  if (!buildId.startsWith(sha.slice(0, 12))) throw new Error('BUILD_ID is not of this commit');

  const zip = path.join(values.out, `${sha}.zip`);
  const manifestFile = path.join(values.out, `${sha}.json`);
  rmSync(manifestFile, { force: true });
  const maps = path.join(values.out, `${sha}.maps.zip`);
  run('package', 'python3', [path.join(HERE, 'make-package.py'), ROOT, `${zip}.partial`, `${maps}.partial`]);
  renameSync(`${zip}.partial`, zip);
  renameSync(`${maps}.partial`, maps);
  const manifest = {
    version: 1,
    sha,
    buildId,
    zipSha256: await fileHash(zip),
    zipBytes: statSync(zip).size,
    publicVariables: Object.fromEntries(Object.entries(publicVariables).map(([n, v]) => [n, sha256(v)])),
    dbconfigSha256: textHash(dbconfig),
    node: process.version,
    startedAt,
    builtAt: new Date().toISOString(),
  };
  // The manifest is written last: its presence means that the zip is complete.
  writeFileSync(`${manifestFile}.partial`, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(`${manifestFile}.partial`, manifestFile);
  for (const name of oldMaps(readdirSync(values.out).map((n) => ({ name: n, time: statSync(path.join(values.out, n)).mtimeMs })))) {
    rmSync(path.join(values.out, name));
    console.log(`Old source maps deleted: ${name}`);
  }
  console.log(`READY ${sha} SHA-256 ${manifest.zipSha256}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
