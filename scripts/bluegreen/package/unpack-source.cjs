#!/usr/bin/env node
/**
 * Writes some files of a commit in a new folder, without a change in the repository folder.
 *
 *   node unpack-source.cjs <repository> <commit> <new folder>
 *
 * main.yml runs it from the commit itself (git show ... | node - ...), so it uses only Node.js, git and
 * tar. It accepts only normal files, inside the expected paths, with names that Windows accepts; and at
 * the end it compares the folder with the commit. It replaces Expand-Archive, which is slow.
 */
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const WANTED = ['package.json', 'prisma', 'scripts/bluegreen'];
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** Problems of one line of "git ls-tree"; an empty text means that the file is accepted. */
function findProblem(mode, name, seen) {
  if (mode !== '100644' && mode !== '100755') return 'is not a normal file';
  if (!WANTED.some((w) => name === w || name.startsWith(`${w}/`))) return 'is outside the expected paths';
  if (/[\x00-\x1f\\:*?"<>|]/.test(name)) return 'has a name that Windows does not accept';
  for (const part of name.split('/')) {
    if (!part || part === '.' || part === '..' || /[. ]$/.test(part) || RESERVED.test(part)) return 'has a path that is not valid';
  }
  if (seen.has(name.toLowerCase())) return 'has the same name as another file';
  seen.add(name.toLowerCase());
  return '';
}

function listFiles(folder, prefix = '') {
  return fs.readdirSync(path.join(folder, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) return listFiles(folder, name);
    if (!entry.isFile()) throw new Error(`${name} is not a normal file`);
    return [name];
  });
}

function unpackSource(repository, commit, target) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('the commit is not valid');
  if (fs.existsSync(target)) throw new Error('the folder already exists');
  const git = (args, options = {}) => execFileSync('git', ['-C', repository, ...args], { maxBuffer: 64 << 20, ...options });
  const files = new Map();
  const seen = new Set();
  for (const line of git(['ls-tree', '-r', '-z', '--full-tree', commit, '--', ...WANTED], { encoding: 'utf8' }).split('\0').filter(Boolean)) {
    const [, mode, id, name] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
    const problem = findProblem(mode, name, seen);
    if (problem) throw new Error(`${name} ${problem}`);
    files.set(name, id);
  }
  for (const w of WANTED) if (![...files.keys()].some((n) => n === w || n.startsWith(`${w}/`))) throw new Error(`${w} is not in the commit`);

  fs.mkdirSync(target);
  const archive = `${target}.tar`;
  // autocrlf off: the files are those of the commit, byte by byte.
  git(['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar', `--output=${archive}`, commit, ...WANTED]);
  // The tar of Windows by its full path: another one reads "C:" as the name of a computer.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  try {
    execFileSync(tar, ['-xf', archive, '-C', target], { stdio: ['ignore', 'inherit', 'inherit'] });
  } finally {
    fs.rmSync(archive, { force: true });
  }
  const written = listFiles(target);
  if (written.length !== files.size) throw new Error(`the folder has ${written.length} files and the commit ${files.size}`);
  for (const name of written) {
    const data = fs.readFileSync(path.join(target, name));
    const id = createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
    if (files.get(name) !== id) throw new Error(`${name} is not equal to the file of the commit`);
  }
  return files.size;
}

module.exports = { findProblem, unpackSource };
// "[stdin]" is the name of a program that arrives through a pipe.
if (require.main === module || module.id === '[stdin]') {
  const [repository, commit, target] = process.argv.slice(2);
  console.log(`Files of the commit: ${unpackSource(repository, commit, path.resolve(target))}`);
}
