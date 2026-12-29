import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { oldMaps } from './build-package.mjs';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const { SEAL, generate, whyGenerate } = createRequire(import.meta.url)('./generate-prisma.cjs');
const { findProblem, unpackSource } = createRequire(import.meta.url)('./unpack-source.cjs');

describe('make-package.py: files that stay out and fast searches', () => {
  const script = path.join(ROOT, 'scripts/bluegreen/package/make-package.py');
  const build = (files: Record<string, string>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'package-'));
    for (const [name, text] of Object.entries({ '.next/BUILD_ID': 'x', 'mcp/dist/server.js': '', ...files })) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    return { zip: path.join(dir, 'out.zip'), maps: path.join(dir, 'maps.zip'), run: spawnSync('python3', [script, dir, path.join(dir, 'out.zip'), path.join(dir, 'maps.zip')], { encoding: 'utf8' }) };
  };
  const list = (zip: string) => JSON.parse(execFileSync('python3', ['-c', 'import json,sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))', zip], { encoding: 'utf8' }));


  it('leaves source maps and build traces out, and keeps the maps apart', () => {
    const name = '.next/server/chunks/[externals]_node:fs_1a2b3c4d._.js';
    const { zip, maps, run } = build({
      [name]: '//# sourceMappingURL=[externals]_node%3Afs_1a2b3c4d._.js.map',
      [`${name}.map`]: 'map',
      '.next/server/page.js.nft.json': '{"files":["chunks/[externals]_node:fs_1a2b3c4d._.js"]}',
      'mcp/dist/server.js.map': 'map',
    });
    expect(run.stderr).toBe('');
    const fixed = '.next/server/chunks/[externals]_node_fs_1a2b3c4d._.js';
    expect(Object.keys(list(zip)).sort()).toEqual(['.next/BUILD_ID', fixed, 'mcp/dist/server.js']);
    expect(list(maps)).toEqual({ [`${fixed}.map`]: 'map', 'mcp/dist/server.js.map': 'map' });
  });
  it.each([
    ['a build trace', '.next/server/p.js.nft.json', '"chunks/[externals]_node_fs_00000000._.js"', 'references without a file'],
    ['a map that has an old name', '.next/server/p.js.map', 'node\\u003afs_1a2b3c4d', 'old names remain'],
  ])('checks the files that stay out too: %s', (_name, file, text, message) => {
    const { run } = build({ '.next/server/chunks/[externals]_node:fs_1a2b3c4d._.js': '', [file]: text });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(message);
  });

  it('finds with the fast searches exactly what the slow ones find', () => {
    // Fixed samples and 20,000 random joins of pieces that are, or almost are, part of a reference.
    const program = String.raw`
import importlib.util, json, random, sys
spec = importlib.util.spec_from_file_location("package", sys.argv[1])
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
ok = b"[externals]_node_fs_1a2b3c4d._.js"
yes = [ok, ok + b".map", b'"server/chunks/' + ok + b'"', b"a/" + ok + ok, ok + b" x/" + ok, b"[externals]_node_[externals]_node_fs_1a2b3c4d._.js",
       b"[externals]_node_x/" + ok, b"\xff\xfe../" + ok + b"\x00", b"[externals]_node_a_b_1a2b3c4d._.js"]
no = [b"", b"a" * 5000, b"[externals]_node_", b"[externals]_node_fs_1a2b3c4._.js", b"[externals]_node_fs_1A2B3C4D._.js", b"[externals]_node:fs_1a2b3c4d._.js",
      b"externals_node_fs_1a2b3c4d._.js", b"[externals]_node_fs_1a2b3c4d.js", b"[externals]_node_fs 1a2b3c4d._.js"]
pieces = [ok, b"[externals]_node_", b"[externals]", b"_node_", b"fs_1a2b3c4d", b"._.js", b".map", b"/", b"..", b"a", b"_", b"[", b"]", b"-", b" ", b'"', b"\n", b"\xe9", b"node:", b"node%3A", b"node%3a", b"node\\u003a", b"fs_00000000"]
random.seed(7)
mixed = [b"".join(random.choices(pieces, k=random.randint(1, 14))) for _ in range(20000)]
forms = p.make_old_forms(["node:fs_1a2b3c4d", "node:crypto_0a0b0c0d"])
result = {"yes": [len(p.find_externals(x)) for x in yes], "no": [len(p.find_externals(x)) for x in no], "different": 0, "found": 0, "old": 0}
for x in yes + no + mixed:
    a, b = p.EXTERNAL.findall(x), any(f in x for f in forms)
    result["different"] += a != p.find_externals(x) or b != p.has_old_form(x, forms)
    result["found"] += bool(a)
    result["old"] += b
print(json.dumps(result))
`;
    const result = JSON.parse(execFileSync('python3', ['-B', '-', script], { input: program, encoding: 'utf8' }));
    expect(result.yes.every((n: number) => n > 0)).toBe(true);
    expect(result.no.every((n: number) => n === 0)).toBe(true);
    expect(result.different).toBe(0);
    // The random samples have both answers, so the comparison means something.
    for (const n of [result.found, result.old]) {
      expect(n).toBeGreaterThan(500);
      expect(n).toBeLessThan(19_500);
    }
  });

  it('keeps the source maps of two packages and touches nothing else', () => {
    const map = (letter: string, time: number) => ({ name: `${letter.repeat(40)}.maps.zip`, time });
    expect(oldMaps([map('a', 1), map('b', 3), map('c', 2), { name: `${'d'.repeat(40)}.zip`, time: 0 }, { name: 'other.maps.zip', time: 0 }])).toEqual([map('a', 1).name]);
  });
});

describe('generate-prisma', () => {
  const engine = 'libquery_engine-test.node';
  /** A folder with a Prisma that only copies its engine and writes the schema. */
  const makeFolder = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'prisma-'));
    const put = (name: string, text: string) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    };
    put('prisma/schema.prisma', 'model A');
    for (const name of ['prisma', '@prisma/client', '@prisma/engines', '@prisma/engines-version']) put(`node_modules/${name}/package.json`, '{"version":"1.0.0"}');
    put(`node_modules/@prisma/engines/${engine}`, 'engine');
    put('node_modules/prisma/build/index.js', `const fs = require('node:fs');
      if (fs.existsSync('fail')) process.exit(3);
      fs.mkdirSync('app/generated/prisma', { recursive: true });
      fs.copyFileSync('node_modules/@prisma/engines/${engine}', 'app/generated/prisma/${engine}');
      fs.writeFileSync('app/generated/prisma/index.js', fs.readFileSync('prisma/schema.prisma'));`);
    return { root, put };
  };

  it('generates without a seal, and keeps the client when all is the same', () => {
    const { root } = makeFolder();
    expect(whyGenerate(root, {})).toContain('no seal');
    generate(root);
    expect(whyGenerate(root, {})).toBe('');
  });
  it.each([
    ['another schema', 'prisma/schema.prisma', 'model B', 'changed: schema'],
    ['one more schema file', 'prisma/more.prisma', 'model C', 'changed: schema'],
    ['another version of Prisma', 'node_modules/prisma/package.json', '{"version":"1.0.1"}', 'changed: versions'],
    ['another version of the client', 'node_modules/@prisma/client/package.json', '{"version":"1.0.1"}', 'changed: versions'],
    ['another engine', `node_modules/@prisma/engines/${engine}`, 'other', 'changed: engines'],
    ['a changed engine in the client', `app/generated/prisma/${engine}`, 'other', 'the generated files changed'],
    ['a changed file in the client', 'app/generated/prisma/index.js', 'other', 'the generated files changed'],
    ['one more file in the client', 'app/generated/prisma/more.js', '', 'the generated files changed'],
    ['a damaged seal', `app/generated/prisma/${SEAL}`, '{', 'not sure'],
    ['a seal of nothing', `app/generated/prisma/${SEAL}`, 'null', 'not sure'],
    ['a package without a version', 'node_modules/prisma/package.json', '{}', 'not sure'],
    ['a configuration file', 'prisma.config.ts', '', 'prisma.config'],
    ['an engine setting in .env', '.env', 'A=1\nPRISMA_CLIENT_ENGINE_TYPE=binary', 'PRISMA_CLIENT_ENGINE_TYPE is set'],
  ])('generates with %s', (_name, file, text, reason) => {
    const { root, put } = makeFolder();
    generate(root);
    put(file, text);
    expect(whyGenerate(root, {})).toContain(reason);
  });
  it.each(['app/generated/prisma/index.js', `app/generated/prisma/${engine}`, `node_modules/@prisma/engines/${engine}`, 'node_modules/@prisma/engines-version/package.json', 'prisma/schema.prisma'])('generates when %s is missing', (file) => {
    const { root } = makeFolder();
    generate(root);
    rmSync(path.join(root, file));
    expect(whyGenerate(root, {})).not.toBe('');
  });
  it('generates on another platform or with an engine setting', () => {
    const { root, put } = makeFolder();
    generate(root);
    expect(whyGenerate(root, { PRISMA_QUERY_ENGINE_LIBRARY: 'x' })).toContain('is set');
    const seal = JSON.parse(readFileSync(path.join(root, 'app/generated/prisma', SEAL), 'utf8'));
    put(`app/generated/prisma/${SEAL}`, JSON.stringify({ ...seal, platform: 'other' }));
    expect(whyGenerate(root, {})).toBe('changed: platform');
  });
  it('leaves no seal after a failure', () => {
    const { root, put } = makeFolder();
    generate(root);
    put('fail', '');
    expect(() => generate(root)).toThrow('prisma generate failed (3)');
    expect(existsSync(path.join(root, 'app/generated/prisma', SEAL))).toBe(false);
  });
});

describe('unpack-source', () => {
  const makeRepository = (files: Record<string, string>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'repository-'));
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'test');
    return { dir, sha: git('rev-parse', 'HEAD'), target: path.join(mkdtempSync(path.join(tmpdir(), 'source-')), 'out') };
  };
  const files = { 'package.json': '{}', 'prisma/schema.prisma': 'a\nb\n', 'prisma/m x/1.sql': 'SELECT 1', 'scripts/bluegreen/lib.ps1': '' };

  it('writes only the expected files, also when the program arrives through a pipe', () => {
    const { dir, sha, target } = makeRepository({ ...files, 'app/other.ts': '' });
    const program = readFileSync(path.join(ROOT, 'scripts/bluegreen/package/unpack-source.cjs'), 'utf8');
    expect(program).toMatch(/^[\x00-\x7f]*$/);
    expect(execFileSync(process.execPath, ['-', dir, sha, target], { input: program, encoding: 'utf8' })).toContain('Files of the commit: 4');
    for (const [name, text] of Object.entries(files)) expect(readFileSync(path.join(target, name), 'utf8')).toBe(text);
    expect(existsSync(path.join(target, 'app'))).toBe(false);
    expect(existsSync(`${target}.tar`)).toBe(false);
    expect(() => unpackSource(dir, sha, target)).toThrow('already exists');
  });
  it.each([
    ['a reserved name', { ...files, 'prisma/aux.sql': '' }, 'path that is not valid'],
    ['a name that Windows rejects', { ...files, 'prisma/a:b.sql': '' }, 'Windows does not accept'],
    ['a missing path', { 'package.json': '', 'prisma/a': '' }, 'is not in the commit'],
  ])('writes nothing with %s', (_name, content, message) => {
    const { dir, sha, target } = makeRepository(content);
    expect(() => unpackSource(dir, sha, target)).toThrow(message);
    expect(existsSync(target)).toBe(false);
  });
  it.each([
    ['120000', 'prisma/a', 'normal file'],
    ['160000', 'prisma/a', 'normal file'],
    ['100644', 'prisma/../../a', 'not valid'],
    ['100644', '../prisma/a', 'outside'],
    ['100644', '/prisma/a', 'outside'],
    ['100644', 'C:/prisma/a', 'outside'],
    ['100644', 'prisma/..\\a', 'Windows'],
    ['100644', 'prisma/a. ', 'not valid'],
    ['100644', 'prisma/COM1.sql', 'not valid'],
    ['100644', 'prisma//a', 'not valid'],
    ['100644', 'prisma/A.sql', 'same name'],
  ])('refuses mode %s and name %s', (mode, name, message) => {
    expect(findProblem(mode, name, new Set(['prisma/a.sql']))).toContain(message);
  });
  it('accepts a normal file', () => {
    expect(findProblem('100644', 'scripts/bluegreen/package/a.ps1', new Set())).toBe('');
  });
});
