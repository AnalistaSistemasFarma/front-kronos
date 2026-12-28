/**
 * Preview service (launchd, one per Mac). Serves ONE worktree at a time with hot reload against the
 * TESTING database, behind an HTTPS link that expires. See README.md.
 *
 * Agents ask for things by writing <worktree>/.next-preview/request.json (cli.mjs does it), so it also
 * works from a sandboxed project thread that has no network. The answer is status.json next to it.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startFrontProxy } from './front-proxy.mjs';
import { sessionToken } from './session-token.mjs';
import { startSqlGateway } from './sql-gateway.mjs';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.PREVIEW_HOME ?? path.join(process.env.HOME, '.synerlink-preview');
const RUN = path.join(BASE, 'run');
const APP = path.join(RUN, 'app');
const RUN_HOME = path.join(RUN, 'home');
const LOGS = path.join(BASE, 'logs');
const PIDS = path.join(BASE, 'pids.json');
const config = JSON.parse(fs.readFileSync(path.join(BASE, 'config.json'), 'utf8'));
const NODE = config.node ?? process.execPath;
const NPM = config.npm ?? '/opt/homebrew/bin/npm';
const APP_PORT = config.appPort ?? 3460;
const PROXY_PORT = config.proxyPort ?? 3461;
const DEFAULT_MINUTES = 120;
const MAX_MINUTES = 480;
const MIN_FREE_MB = config.minFreeMb ?? 4096;
const MAX_APP_MB = config.maxAppMb ?? 5120;
const WORK_DIR = '.next-preview';
const EXCLUDE = ['/node_modules', '/.next*', '.git', '.env*', '/dbconfig.js', '/app/generated', '/next-env.d.ts', '*.tsbuildinfo', '/mcp', '/puente-hilos', '/e2e', '/docs', '/coverage', '/test-results'];

for (const dir of [APP, RUN_HOME, LOGS]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

let active = null;
const log = (text) => console.log(`${new Date().toISOString()} ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- memory
function freeMb() {
  const out = execFileSync('/usr/bin/vm_stat', { encoding: 'utf8' });
  const page = Number(out.match(/page size of (\d+)/)[1]);
  const pages = (name) => Number(out.match(new RegExp(`Pages ${name}:\\s+(\\d+)`))?.[1] ?? 0);
  return Math.round(((pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * page) / 1048576);
}

/** Memory of the dev server: the whole process group started by the broker. */
function appMb(pid) {
  try {
    const rows = execFileSync('/bin/ps', ['-axo', 'pgid=,rss='], { encoding: 'utf8' }).trim().split('\n');
    return Math.round(rows.map((r) => r.trim().split(/\s+/).map(Number)).filter(([g]) => g === pid).reduce((sum, [, rss]) => sum + rss, 0) / 1024);
  } catch {
    return 0;
  }
}

// ---------- processes (each child leads its own group, so stopping one never touches others)
const children = new Map();
function savePids() {
  fs.writeFileSync(PIDS, JSON.stringify([...children.values()].map((c) => c.pid)), { mode: 0o600 });
}
function start(name, cmd, args, options) {
  const out = fs.openSync(path.join(LOGS, `${name}.log`), 'w', 0o600);
  const child = spawn(cmd, args, { ...options, detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  children.set(name, child);
  savePids();
  child.on('error', (e) => log(`${name}: ${e.message}`));
  child.on('exit', (code, signal) => {
    log(`${name} ended (${signal ?? code})`);
    if (children.get(name) === child) children.delete(name);
    savePids();
  });
  return child;
}
async function stopGroup(pid) {
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    try {
      process.kill(-pid, signal);
    } catch {
      return;
    }
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      try {
        process.kill(-pid, 0);
      } catch {
        return;
      }
    }
  }
}
async function stopChild(name) {
  const child = children.get(name);
  if (!child) return;
  children.delete(name);
  await stopGroup(child.pid);
}
/** Children of a previous broker: only pids it recorded and that still belong to the preview. */
async function stopLeftovers() {
  let pids = [];
  try {
    pids = JSON.parse(fs.readFileSync(PIDS, 'utf8'));
  } catch {}
  for (const pid of pids) {
    let command = '';
    try {
      command = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
    } catch {}
    if (command.includes(RUN) || command.includes(`127.0.0.1:${PROXY_PORT}`)) await stopGroup(pid);
  }
}

function sandboxed(online, sqlPort, cmd, args) {
  return ['/usr/bin/sandbox-exec', ['-D', `RUN=${RUN}`, '-D', `SQL=localhost:${sqlPort ?? 1}`, '-D', `ONLINE=${online ? 'yes' : 'no'}`, '-f', path.join(HERE, 'app.sb'), cmd, ...args]];
}
const baseEnv = {
  PATH: `${path.dirname(NODE)}:/usr/bin:/bin:/usr/sbin:/sbin`,
  HOME: RUN_HOME,
  TMPDIR: RUN_HOME,
  LANG: 'es_CO.UTF-8',
  NEXT_TELEMETRY_DISABLED: '1',
  OPENUI_TELEMETRY_DISABLED: '1',
};

// ---------- database target: read from the testing server into memory, never written here
async function databaseTarget() {
  const { host, envFile, database, restrictedUser } = config.testing;
  const { stdout } = await run('/usr/bin/ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, `findstr /B DATABASE_URL "${envFile}"`]);
  const url = stdout.trim().replace(/^DATABASE_URL\s*=\s*/, '').replace(/^"|"$/g, '');
  const get = (name) => url.match(new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(\\{[^}]*\\}|[^;]*)`, 'i'))?.[1]?.replace(/^\{|\}$/g, '');
  const [server, port] = url.match(/^sqlserver:\/\/([^;]+)/)[1].split(':');
  if (get('database') !== database) throw new Error('la base de pruebas del servidor no es la esperada');
  return { host: server, server, port: Number(port ?? 1433), database, restrictedUser, user: get('user') ?? get('username'), password: get('password') };
}

// ---------- copy of the worktree
async function syncFrom(source) {
  // Times are kept: rewriting them would make the dev server recompile everything.
  const args = ['-rlt', '--delete', '--itemize-changes', ...EXCLUDE.map((e) => `--exclude=${e}`), `${source}/`, `${APP}/`];
  const { stdout } = await run('/usr/bin/rsync', args, { maxBuffer: 64 * 1048576 });
  return stdout.split('\n').filter(Boolean).length;
}
const hashOf = (files) => {
  const h = createHash('sha256');
  for (const f of files) h.update(fs.readFileSync(path.join(APP, f)));
  return h.digest('hex');
};
const readMark = (name) => {
  try {
    return fs.readFileSync(path.join(RUN_HOME, name), 'utf8');
  } catch {
    return '';
  }
};
async function prepare(step) {
  const deps = hashOf(['package.json', 'package-lock.json']);
  const env = { ...baseEnv, npm_config_cache: path.join(RUN_HOME, 'npm'), npm_config_update_notifier: 'false', PUPPETEER_SKIP_DOWNLOAD: '1' };
  let changed = false;
  if (readMark('deps.sha') !== deps || !fs.existsSync(path.join(APP, 'node_modules'))) {
    step('Instalando dependencias');
    const [cmd, args] = sandboxed(true, null, NODE, [NPM, 'ci', '--prefer-offline', '--no-audit', '--no-fund']);
    await run(cmd, args, { cwd: APP, env, maxBuffer: 64 * 1048576 });
    fs.writeFileSync(path.join(RUN_HOME, 'deps.sha'), deps);
    changed = true;
  }
  const schema = hashOf(['prisma/schema.prisma', 'package-lock.json']);
  if (readMark('schema.sha') !== schema || !fs.existsSync(path.join(APP, 'app/generated/prisma/index.js'))) {
    step('Generando el cliente de la base');
    const [cmd, args] = sandboxed(true, null, NODE, ['node_modules/prisma/build/index.js', 'generate']);
    await run(cmd, args, { cwd: APP, env: { ...env, PRISMA_HIDE_UPDATE_MESSAGE: '1' }, maxBuffer: 64 * 1048576 });
    fs.writeFileSync(path.join(RUN_HOME, 'schema.sha'), schema);
    changed = true;
  }
  fs.copyFileSync(path.join(HERE, 'dbconfig.preview.js'), path.join(APP, 'dbconfig.js'));
  return changed;
}

// ---------- parts of a running preview
async function openTunnel() {
  start('tunnel', config.cloudflared ?? '/opt/homebrew/bin/cloudflared', ['tunnel', '--no-autoupdate', '--config', '/dev/null', '--url', `http://127.0.0.1:${PROXY_PORT}`], {
    env: { PATH: '/usr/bin:/bin', HOME: RUN_HOME },
  });
  const file = path.join(LOGS, 'tunnel.log');
  for (let i = 0; i < 300; i++) {
    await sleep(100);
    const text = fs.readFileSync(file, 'utf8');
    const url = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (url && /Registered tunnel connection/.test(text)) return url;
    if (!children.has('tunnel')) break;
  }
  throw new Error('no se pudo abrir el enlace público');
}

async function startApp(state) {
  // Allow-list on purpose: the testing .env is never copied. Without those keys there is no mail,
  // Microsoft 365, push, SAP monitor or scheduler, and the sandbox has no network for them anyway.
  const env = {
    ...baseEnv,
    NODE_ENV: 'development',
    NODE_OPTIONS: '--max-old-space-size=3072 --no-deprecation',
    PORT: String(APP_PORT),
    SYNERLINK_ENTORNO: 'pruebas',
    NEXTAUTH_URL: state.url,
    NEXTAUTH_SECRET: state.secret,
    TUNNEL_ALLOWED_ORIGIN: new URL(state.url).host,
    PREVIEW_SQL_PORT: String(state.gateway.port),
    DATABASE_URL: `sqlserver://127.0.0.1:${state.gateway.port};database=preview;user=preview;password=preview;encrypt=DANGER_PLAINTEXT;trustServerCertificate=true`,
    NEXT_PUBLIC_SENTRY_DSN: '',
    SCHEDULER_DISABLED: 'true',
    SYSTEM_METRICS_ENABLED: 'false',
    AGENT_TASK_DISPATCH_DISABLED: 'true',
  };
  const [cmd, args] = sandboxed(false, state.gateway.port, NODE, [path.join(APP, 'node_modules/next/dist/bin/next'), 'dev', '-p', String(APP_PORT), '-H', '127.0.0.1']);
  start('app', cmd, args, { cwd: APP, env });
  const file = path.join(LOGS, 'app.log');
  for (let i = 0; i < 600; i++) {
    await sleep(100);
    if (/Ready in/.test(fs.readFileSync(file, 'utf8'))) return;
    if (!children.has('app')) break;
  }
  throw new Error(`la aplicación no arrancó: ${fs.readFileSync(file, 'utf8').slice(-600)}`);
}

const cookieFor = (state) => `__Secure-next-auth.session-token=${sessionToken({ email: config.qaUser, secret: state.secret })}; preview_key=${state.key}`;
async function warm(state, route) {
  for (const target of ['/login', '/api/auth/session', route]) {
    await fetch(`http://127.0.0.1:${PROXY_PORT}${target}`, { headers: { cookie: cookieFor(state) }, redirect: 'manual', signal: AbortSignal.timeout(120_000) })
      .then((r) => r.arrayBuffer())
      .catch((e) => log(`warm ${target}: ${e.message}`));
  }
}

function watch(state) {
  let timer = null;
  let busy = false;
  let again = false;
  const sync = async () => {
    if (busy) return void (again = true);
    busy = true;
    try {
      const count = await syncFrom(state.source);
      if (count) {
        log(`synced ${count} change(s)`);
        const restart = await prepare((text) => log(text));
        if (restart && active === state) {
          await stopChild('app');
          await startApp(state);
        }
        report(state, { state: 'ready', syncedAt: new Date().toISOString() });
      }
    } catch (e) {
      log(`sync: ${e.message}`);
      report(state, { state: 'ready', problem: `No se copió el último cambio: ${e.message.slice(0, 400)}` });
    } finally {
      busy = false;
      if (again) {
        again = false;
        void sync();
      }
    }
  };
  const watcher = fs.watch(state.source, { recursive: true }, (_event, file) => {
    if (!file || /^(node_modules|\.next[^/]*|\.git|mcp|puente-hilos|docs|e2e)(\/|$)/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(sync, 120);
  });
  watcher.on('error', (e) => log(`watch: ${e.message}`));
  return watcher;
}

function report(state, extra) {
  state.status = {
    ...state.status,
    problem: undefined,
    source: state.source,
    link: state.url && `${state.url}${state.route}${state.route.includes('?') ? '&' : '?'}k=${state.key}`,
    expiresAt: state.expiresAt && new Date(state.expiresAt).toISOString(),
    ...extra,
  };
  answer(state.source, state.status);
}
function answer(source, status) {
  const dir = path.join(source, WORK_DIR);
  try {
    const temp = path.join(dir, `.status-${process.pid}`);
    fs.writeFileSync(temp, JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    fs.renameSync(temp, path.join(dir, 'status.json'));
  } catch (e) {
    log(`status of ${source}: ${e.message}`);
  }
}

async function stopPreview(reason) {
  const state = active;
  if (!state) return;
  active = null;
  log(`stopping: ${reason}`);
  state.watcher?.close();
  await Promise.all([stopChild('tunnel'), stopChild('app')]);
  state.gateway?.close();
  state.proxy?.closeAllConnections();
  await new Promise((r) => (state.proxy ? state.proxy.close(r) : r()));
  answer(state.source, { state: 'stopped', reason, source: state.source });
}

async function startPreview(source, request) {
  const minutes = Math.min(MAX_MINUTES, Math.max(5, Number(request.minutes) || DEFAULT_MINUTES));
  const route = /^\/[\w\-./()[\]?=&%]*$/.test(request.route ?? '') ? request.route : '/process/chat';
  const began = Date.now();
  if (active && active.source !== source && !request.take) {
    return answer(source, { state: 'busy', id: request.id, by: active.source, until: new Date(active.expiresAt).toISOString() });
  }
  const previous = active;
  if (!previous) {
    const free = freeMb();
    if (free < MIN_FREE_MB) return answer(source, { state: 'error', id: request.id, problem: `Memoria insuficiente en este Mac: ${free} MB disponibles, se necesitan ${MIN_FREE_MB}.` });
  }
  const state = previous ?? { key: randomBytes(18).toString('base64url'), secret: randomBytes(32).toString('base64url') };
  if (previous && previous.source !== source) {
    previous.watcher?.close();
    answer(previous.source, { state: 'stopped', reason: 'otra copia tomó la vista previa', source: previous.source });
  }
  Object.assign(state, { route, expiresAt: Date.now() + minutes * 60_000, status: { id: request.id } });
  const changedSource = state.source !== source;
  state.source = source;
  active = state;
  const step = (text) => {
    log(text);
    report(state, { state: 'starting', step: text });
  };
  try {
    step('Copiando el código');
    const opening = previous ? null : Promise.all([
      startFrontProxy({ port: PROXY_PORT, appPort: APP_PORT, session: () => ({ key: active?.key, expiresAt: active?.expiresAt ?? 0 }) }).then((p) => (state.proxy = p)).then(openTunnel),
      databaseTarget().then((target) => startSqlGateway({ target, log: (m) => log(`sql: ${m}`) })),
    ]);
    opening?.catch(() => {});
    await syncFrom(source);
    const rebuilt = await prepare(step);
    if (opening) [state.url, state.gateway] = await opening;
    if (rebuilt || !children.has('app')) {
      step('Arrancando la aplicación');
      await stopChild('app');
      await startApp(state);
    }
    if (changedSource || !state.watcher) state.watcher = watch(state);
    step('Preparando la pantalla');
    await warm(state, route);
    report(state, { state: 'ready', step: undefined, secondsToReady: Math.round((Date.now() - began) / 1000) });
    log(`ready in ${Date.now() - began} ms, app ${appMb(children.get('app')?.pid)} MB`);
  } catch (e) {
    log(`failed: ${e.stack}`);
    await stopPreview('error');
    answer(source, { state: 'error', id: request.id, problem: String(e.message).slice(0, 1500) });
  }
}

async function screenshot(source, request) {
  if (active?.source !== source || active.status?.state !== 'ready') return answer(source, { state: 'error', id: request.id, problem: 'Inicie primero la vista previa.' });
  const state = active;
  const dir = path.join(source, WORK_DIR);
  const width = Math.min(1920, Math.max(320, Number(request.width) || 390));
  const height = width < 700 ? 844 : 900;
  const file = path.join(dir, `shot-${width}-${request.dark ? 'dark' : 'light'}.png`);
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch();
  try {
    const host = new URL(state.url).hostname;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 700 ? 2 : 1, isMobile: width < 700, hasTouch: width < 700, colorScheme: request.dark ? 'dark' : 'light', locale: 'es-CO', timezoneId: 'America/Bogota' });
    await context.addCookies(cookieFor(state).split('; ').map((c) => ({ name: c.slice(0, c.indexOf('=')), value: c.slice(c.indexOf('=') + 1), domain: host, path: '/', secure: true, httpOnly: true })));
    const page = await context.newPage();
    const route = /^\/[^\s]*$/.test(request.route ?? '') ? request.route : state.route;
    await page.goto(`${state.url}${route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(Math.min(15_000, Number(request.wait) || 4_000));
    await page.screenshot({ path: file });
    report(state, { state: 'ready', id: request.id, screenshot: file, screenshotUrl: page.url() });
  } catch (e) {
    report(state, { state: 'ready', id: request.id, problem: `No se pudo tomar la captura: ${e.message.slice(0, 400)}` });
  } finally {
    await browser.close();
  }
}

// ---------- requests
function requestFiles() {
  const found = [];
  const walk = (dir, parts) => {
    if (!parts.length) return void found.push(dir);
    const [part, ...rest] = parts;
    if (part !== '*') return walk(path.join(dir, part), rest);
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const e of entries) if (e.isDirectory()) walk(path.join(dir, e.name), rest);
  };
  for (const pattern of config.worktrees) walk('/', `${pattern}/${WORK_DIR}/request.json`.split('/').filter(Boolean));
  return found.filter((f) => fs.existsSync(f));
}

async function handle(file) {
  const source = path.dirname(path.dirname(file));
  let request;
  try {
    if (!fs.lstatSync(file).isFile() || !fs.lstatSync(path.dirname(file)).isDirectory()) return;
    request = JSON.parse(fs.readFileSync(file, 'utf8'));
  } finally {
    fs.rmSync(file, { force: true });
  }
  if (!fs.existsSync(path.join(source, 'next.config.ts'))) return answer(source, { state: 'error', id: request.id, problem: 'La carpeta no es una copia de front-kronos.' });
  log(`${request.action} from ${source}`);
  if (request.action === 'start') await startPreview(source, request);
  else if (request.action === 'shot') await screenshot(source, request);
  else if (request.action === 'stop') {
    if (active?.source === source) await stopPreview('pedido');
    answer(source, { state: 'stopped', id: request.id, reason: 'pedido', source });
  }
}

let ending = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    if (ending) return;
    ending = true;
    await stopPreview('servicio detenido');
    process.exit(0);
  });
}

await stopLeftovers();
log(`preview service ready, ${freeMb()} MB available`);
for (let tick = 0; !ending; tick++) {
  try {
    for (const file of requestFiles()) await handle(file);
    if (active && Date.now() > active.expiresAt) await stopPreview('venció');
    if (active && !children.has('tunnel')) await stopPreview('se cerró el enlace');
    if (active && tick % 15 === 0) {
      const used = appMb(children.get('app')?.pid);
      if (!children.has('app') || used > MAX_APP_MB) {
        log(`restarting the app (${used} MB)`);
        await stopChild('app');
        await startApp(active);
      }
    }
  } catch (e) {
    log(`loop: ${e.stack}`);
    if (active && !children.has('app')) await stopPreview('error');
  }
  await sleep(700);
}
