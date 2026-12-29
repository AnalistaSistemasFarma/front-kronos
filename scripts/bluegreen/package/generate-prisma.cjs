#!/usr/bin/env node
/**
 * Generates the Prisma client of a folder, or keeps the installed one when it is surely the same.
 *
 *   node generate-prisma.cjs <folder of the application>
 *
 * After each generation, a seal inside the generated client records what it was made from (schema,
 * versions of the Prisma packages, platform, engine files) and the hash of every generated file. The
 * client is kept only if all of that is still equal. No seal, a missing file, an error or any
 * difference = generate. A client that another route generated has no valid seal, so it is not kept.
 *
 * It starts the Prisma of the folder directly: npx reads about a thousand files of npm first, which is
 * slow when they are not in the memory of the server.
 */
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CLIENT = path.join('app', 'generated', 'prisma');
const SEAL = '.bluegreen-generated.json';
const PACKAGES = ['prisma', '@prisma/client', '@prisma/engines', '@prisma/engines-version'];
const isEngine = (name) => /(?:query|schema)[_-]engine/.test(name) && !/\.(?:js|wasm)$/.test(name);

const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Hash of every file under a folder. A link is an error: its content can change without a trace. */
function hashFolder(root, wanted = () => true) {
  const found = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const name = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(name);
      else if (!entry.isFile()) throw new Error(`${name} is not a normal file`);
      else if (name !== SEAL && wanted(name)) found[name] = hash(path.join(root, name));
    }
  };
  walk('');
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** What the generated client depends on. */
function readInputs(root) {
  const modules = path.join(root, 'node_modules');
  const inputs = {
    platform: `${process.platform}-${process.arch}`,
    schema: hashFolder(path.join(root, 'prisma'), (name) => name.endsWith('.prisma')),
    versions: Object.fromEntries(PACKAGES.map((n) => [n, JSON.parse(fs.readFileSync(path.join(modules, n, 'package.json'), 'utf8')).version])),
    engines: hashFolder(path.join(modules, '@prisma', 'engines'), isEngine),
  };
  if (!inputs.schema['schema.prisma']) throw new Error('prisma/schema.prisma is missing');
  if (!Object.values(inputs.versions).every(Boolean)) throw new Error('a Prisma package has no version');
  return inputs;
}

/** Why the client must be generated again; an empty text means that the installed one is the same. */
function whyGenerate(root, env = process.env) {
  try {
    const envFile = path.join(root, '.env');
    const lines = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').split('\n') : [];
    const names = lines.map((line) => line.split('=')[0].trim().replace(/^export\s+/, ''));
    const setting = [...Object.keys(env), ...names].find((n) => /^PRISMA_.*(?:ENGINE|GENERATE|BINARY|TARGET)/i.test(n));
    if (setting) return `${setting} is set`;
    if (fs.readdirSync(root).some((n) => /^prisma\.config\./.test(n))) return 'there is a prisma.config file';
    const client = path.join(root, CLIENT);
    if (!fs.existsSync(path.join(client, SEAL))) return 'the client has no seal';
    const seal = JSON.parse(fs.readFileSync(path.join(client, SEAL), 'utf8'));
    const inputs = readInputs(root);
    for (const key of Object.keys(inputs)) if (JSON.stringify(seal[key]) !== JSON.stringify(inputs[key])) return `changed: ${key}`;
    const files = hashFolder(client);
    if (JSON.stringify(seal.files) !== JSON.stringify(files)) return 'the generated files changed';
    const engines = Object.entries(files).filter(([name]) => isEngine(name));
    const installed = new Set(Object.values(inputs.engines));
    if (!engines.length || !engines.every(([, h]) => installed.has(h))) return 'the engine of the client is not the installed one';
    if (!files['index.js']) return 'the client is not complete';
    return '';
  } catch (error) {
    return `not sure: ${error.message}`;
  }
}

function generate(root) {
  const seal = path.join(root, CLIENT, SEAL);
  fs.rmSync(seal, { force: true });
  let before;
  try { before = readInputs(root); } catch { /* no seal: the next run generates again */ }
  const cli = path.join(root, 'node_modules', 'prisma', 'build', 'index.js');
  const run = spawnSync(process.execPath, [cli, 'generate'], { cwd: root, stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`prisma generate failed (${run.error ? run.error.message : run.status})`);
  if (!before) return;
  if (JSON.stringify(readInputs(root)) !== JSON.stringify(before)) return;
  fs.writeFileSync(seal, `${JSON.stringify({ ...before, files: hashFolder(path.join(root, CLIENT)) })}\n`);
}

function main([folder]) {
  if (!folder) throw new Error('use: generate-prisma.cjs <folder>');
  const root = path.resolve(folder);
  const started = Date.now();
  const reason = whyGenerate(root);
  const seconds = () => ((Date.now() - started) / 1000).toFixed(1);
  if (!reason) {
    console.log(`Prisma client kept: schema, versions, platform, engine and files are the same (${seconds()} s)`);
    return;
  }
  console.log(`Prisma client is generated: ${reason}`);
  generate(root);
  console.log(`Prisma client ready (${seconds()} s)`);
}

module.exports = { CLIENT, SEAL, whyGenerate, generate };
if (require.main === module) main(process.argv.slice(2));
