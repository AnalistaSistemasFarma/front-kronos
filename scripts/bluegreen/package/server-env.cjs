#!/usr/bin/env node
/**
 * Compares the private settings of the server with the package, and writes them into it.
 * It prints names and counts, never values.
 *
 *   node server-env.cjs check <manifest.json> <.env> <dbconfig.js>
 *   node server-env.cjs fill  <.next folder>  <.env>
 *
 * The package is built without any private value: next.config.ts inlines five of them, and the build
 * puts a marker in their place (markers.json). NEXT_PUBLIC_ values reach the browser at build time, so
 * they must be the same in the package and in the server.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MARKERS = require('./markers.json');
const PREFIX = 'zzmark-';
/** Inlined by next.config.ts and empty in production: a package cannot carry it. */
const MUST_BE_EMPTY = ['ONEDRIVE_ROOT_FOLDER'];

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
/** Hash of a text file that does not change with the line endings of Windows. */
const textHash = (file) => sha256(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));

function parseEnv(text) {
  const env = {};
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const at = line.indexOf('=');
    const name = line.slice(0, at).trim();
    if (at < 1 || !/^[A-Za-z_]\w*$/.test(name)) continue;
    env[name] = line.slice(at + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return env;
}

/** Differences between the server and the package; an empty list means that they match. */
function findProblems(manifest, env, dbconfigHash) {
  const problems = [];
  const built = manifest.publicVariables || {};
  const names = new Set([...Object.keys(built), ...Object.keys(env).filter((n) => n.startsWith('NEXT_PUBLIC_'))]);
  for (const name of [...names].sort()) {
    if (!(name in env)) problems.push(`${name} is in the package but not in the server`);
    else if (!(name in built)) problems.push(`${name} is in the server but not in the package`);
    else if (sha256(env[name]) !== built[name]) problems.push(`${name} has a different value in the package`);
  }
  for (const name of MUST_BE_EMPTY) if (env[name]) problems.push(`${name} has a value in the server: the package does not carry it`);
  for (const name of Object.values(MARKERS)) {
    if (!env[name]) problems.push(`${name} has no value in the server`);
    else if (/["'`\\$\r\n]/.test(env[name])) problems.push(`${name} has a character that needs escaping`);
  }
  if (manifest.dbconfigSha256 !== dbconfigHash) problems.push('dbconfig.js is not the one of the package');
  return problems;
}

function fillMarkers(root, env) {
  const counts = Object.fromEntries(Object.values(MARKERS).map((n) => [n, 0]));
  const problems = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(file); continue; }
      if (!entry.isFile()) continue;
      const raw = fs.readFileSync(file);
      if (!raw.includes(PREFIX)) continue;
      let text = raw.toString('utf8');
      if (!Buffer.from(text, 'utf8').equals(raw)) throw new Error(`binary file with a marker: ${path.relative(root, file)}`);
      for (const [marker, name] of Object.entries(MARKERS)) {
        const parts = text.split(marker);
        counts[name] += parts.length - 1;
        text = parts.join(env[name]);
      }
      if (text.includes(PREFIX)) problems.push(`unknown marker in ${path.relative(root, file)}`);
      fs.writeFileSync(file, text);
    }
  };
  walk(root);
  for (const [name, n] of Object.entries(counts)) if (!n) problems.push(`marker not found in the package: ${name}`);
  return { counts, problems };
}

function main([command, first, envFile, dbconfig]) {
  const env = parseEnv(fs.readFileSync(envFile, 'utf8'));
  let problems;
  if (command === 'check') {
    problems = findProblems(JSON.parse(fs.readFileSync(first, 'utf8').replace(/^\uFEFF/, '')), env, textHash(dbconfig));
  } else if (command === 'fill') {
    const result = fillMarkers(first, env);
    console.log(`Values written: ${JSON.stringify(result.counts)}`);
    problems = result.problems;
  } else throw new Error('use: check | fill');
  for (const p of problems) console.log(`::error::${p}`);
  return problems.length ? 1 : 0;
}

module.exports = { MARKERS, MUST_BE_EMPTY, parseEnv, findProblems, fillMarkers, textHash, sha256 };
if (require.main === module) process.exit(main(process.argv.slice(2)));
