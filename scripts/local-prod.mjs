/**
 * Runs SynerLink locally the way production runs it: one full build, then `next start`.
 * `npm run dev` compiles every screen on first visit (up to a minute each) and grows in RAM over
 * the hours; this mode answers in milliseconds but does not reload on code changes.
 *
 *   npm run local            build only when code changed since the last build, then start on 8080
 *   npm run local -- --rebuild   always build
 *   npm run local -- --no-build  start the existing build
 *   PORT=8081 npm run local  another port
 *
 * Never stops another process: if the port is busy it says so and exits.
 */
import { spawn, spawnSync } from 'child_process';
import { existsSync, readdirSync, statSync } from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const PORT = Number(process.env.PORT || 8080);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const args = new Set(process.argv.slice(2));

// Folders and files whose changes require a new build.
const SOURCES = ['app', 'components', 'lib', 'public', 'prisma', 'worker', 'hooks', 'styles', 'types'];
const SOURCE_FILES = ['next.config.ts', 'package.json', 'package-lock.json', 'tsconfig.json', 'middleware.ts', 'postcss.config.mjs'];
const SKIP_DIRS = new Set(['node_modules', '.next', 'generated', '__tests__', 'coverage']);

function newestMtime(target) {
  if (!existsSync(target)) return 0;
  const st = statSync(target);
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = 0;
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    newest = Math.max(newest, newestMtime(path.join(target, entry.name)));
  }
  return newest;
}

function changedSinceBuild() {
  const buildId = path.join(root, '.next', 'BUILD_ID');
  if (!existsSync(buildId)) return { changed: true, reason: 'no hay compilación previa' };
  const builtAt = statSync(buildId).mtimeMs;
  for (const item of [...SOURCES, ...SOURCE_FILES]) {
    if (newestMtime(path.join(root, item)) > builtAt) return { changed: true, reason: `cambió ${item}` };
  }
  return { changed: false, reason: '' };
}

function prismaClientStale() {
  const schema = path.join(root, 'prisma', 'schema.prisma');
  const client = path.join(root, 'app', 'generated', 'prisma', 'index.js');
  return existsSync(schema) && (!existsSync(client) || statSync(schema).mtimeMs > statSync(client).mtimeMs);
}

function portBusy(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(true));
    server.once('listening', () => server.close(() => resolve(false)));
    server.listen(port);
  });
}

function run(cmdArgs, env) {
  const r = spawnSync(process.execPath, cmdArgs, { cwd: root, stdio: 'inherit', env });
  return r.status ?? 1;
}

if (await portBusy(PORT)) {
  console.error(`\n✖ El puerto ${PORT} está ocupado (¿quedó encendido "npm run dev" u otro servidor?).`);
  console.error('  Deténgalo con Ctrl+C en su terminal o use otro puerto: PORT=8081 npm run local\n');
  process.exit(1);
}

// The build needs more memory than Node's default (it fails silently otherwise).
const buildEnv = {
  ...process.env,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=8192`.trim(),
};

if (prismaClientStale()) {
  console.log('▶ El esquema de Prisma cambió: generando el cliente…');
  if (run([path.join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'generate'], buildEnv) !== 0) process.exit(1);
}

const { changed, reason } = changedSinceBuild();
const mustBuild = !args.has('--no-build') && (args.has('--rebuild') || changed);
if (mustBuild) {
  console.log(`▶ Compilando en modo producción (${args.has('--rebuild') ? 'pedido con --rebuild' : reason}). Tarda unos 3 minutos…`);
  const started = Date.now();
  if (run([nextBin, 'build', '--turbopack'], buildEnv) !== 0) {
    console.error('\n✖ La compilación falló: revise el error de arriba. No se inició el servidor.');
    process.exit(1);
  }
  console.log(`✔ Compilado en ${Math.round((Date.now() - started) / 1000)} s.`);
} else if (!existsSync(path.join(root, '.next', 'BUILD_ID'))) {
  console.error('✖ No hay compilación previa: quite --no-build.');
  process.exit(1);
} else {
  console.log('▶ Sin cambios desde la última compilación: se reutiliza.');
}

console.log(`▶ SynerLink (modo producción) en http://localhost:${PORT} — Ctrl+C para detener.`);
console.log('  Ojo: los cambios de código NO se ven hasta volver a correr "npm run local".\n');
const child = spawn(process.execPath, [nextBin, 'start', '-p', String(PORT)], { cwd: root, stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
