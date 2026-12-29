import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCoverage } from './e2e-coverage.mjs';
import durations from './e2e-durations.json';
import { FULL_SHARDS, planE2e, publicSpecs, routeSegments, spread } from './e2e-plan.mjs';

function project(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'e2e-plan-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

const root = project({
  'app/layout.tsx': "import './globals.css';",
  'app/globals.css': '',
  'app/(hub)/orders/page.tsx': "import { Table } from '@/components/Table';",
  'app/(hub)/orders/[id]/page.tsx': "import '@/components/Detail';",
  'app/login/page.tsx': "import styles from './login.module.css';",
  'app/login/login.module.css': '',
  'app/api/orders/[id]/route.ts': '',
  'components/Table.tsx': "export * from './row';",
  'components/row/index.tsx': '',
  'components/Detail.tsx': '',
  'components/Unused.tsx': '',
  'e2e/orders.spec.ts': "page.goto('/orders?x=1'); page.route('/api/orders/7');",
  'e2e/detail.spec.ts': 'page.goto(`/orders/${id}`);',
  'e2e/login.spec.ts': "page.goto('/login');",
  'e2e/other.session.spec.ts': "page.goto('/login');",
});
const plan = (...changed: string[]) => planE2e({ root, changed });

describe('planE2e', () => {
  it('runs everything without a list, for shared files and for the root layout', () => {
    for (const p of [planE2e({ root, changed: [] }), plan('package.json'), plan('middleware.ts'), plan('app/globals.css')]) {
      expect(p).toMatchObject({ run: true, specs: [] });
      expect(p.shards).toHaveLength(FULL_SHARDS);
    }
  });
  it('follows the imports of the page a spec opens, also through folders and styles', () => {
    expect(plan('components/row/index.tsx').specs).toEqual(['e2e/orders.spec.ts']);
    expect(plan('app/login/login.module.css').specs).toEqual(['e2e/login.spec.ts']);
    expect(plan('components/Detail.tsx').specs).toEqual(['e2e/detail.spec.ts']);
  });
  it('covers API routes named by a spec, changed specs and deleted files', () => {
    expect(plan('app/api/orders/[id]/route.ts').specs).toEqual(['e2e/orders.spec.ts']);
    expect(plan('e2e/login.spec.ts').specs).toEqual(['e2e/login.spec.ts']);
    expect(plan('components/row.tsx').run).toBe(false);
  });
  it('only builds when no screen is reached', () => {
    expect(plan('docs/readme.md', 'mcp/src/a.ts')).toMatchObject({ run: false, shards: [1] });
    expect(plan('components/Unused.tsx').run).toBe(false);
  });
  it('reads route segments without groups', () => {
    expect(routeSegments('app/(hub)/orders/[id]/page.tsx')).toEqual(['orders', '[id]']);
  });
});

describe('spread by duration', () => {
  const repo = process.cwd();
  const all = publicSpecs(repo);
  const split = (groups: Record<string, string>) => Object.values(groups).map((g) => g.split(' ').filter(Boolean));

  it('puts every spec of the repository in exactly one shard', () => {
    const groups = split(planE2e({ root: repo, changed: [], durations }).groups);
    expect(groups).toHaveLength(FULL_SHARDS);
    expect(groups.flat().sort()).toEqual([...all].sort());
    expect(groups.every((g) => g.length > 0)).toBe(true);
  });
  it('gives Playwright a filter that matches only that file', () => {
    // Playwright reads each argument as a regular expression against the absolute path.
    for (const spec of all) expect(all.filter((f: string) => new RegExp(spec, 'i').test(`/repo/${f}`))).toEqual([spec]);
  });
  it('balances the work and still places specs that were never measured', () => {
    const work = split(spread(all, FULL_SHARDS, durations)).map((g) => g.reduce((sum, s) => sum + ((durations as Record<string, number>)[s] ?? 0), 0));
    expect(Math.max(...work)).toBeLessThan((work.reduce((a, b) => a + b, 0) / FULL_SHARDS) * 1.25);
    expect(split(spread(['e2e/a.spec.ts', 'e2e/new.spec.ts', 'e2e/b.spec.ts'], 2, { 'e2e/a.spec.ts': 9, 'e2e/b.spec.ts': 1 })).flat()).toHaveLength(3);
  });
});

describe('checkCoverage', () => {
  const ran = (...files: string[][]) => files.map((f, i) => ({ shard: String(i + 1), files: f }));
  it('accepts each spec in one shard and rejects a missing or repeated one', () => {
    expect(checkCoverage(['a', 'b'], ran(['a'], ['b']), true)).toEqual([]);
    expect(checkCoverage(['a', 'b'], ran(['a'], []), true)).toEqual(['b did not run']);
    expect(checkCoverage(['a', 'b'], ran(['a'], ['a', 'b']), true)).toEqual(['a ran in shards 1, 2']);
  });
  it('accepts a spec split by Playwright itself when there were no groups', () => {
    expect(checkCoverage(['a'], ran(['a'], ['a']), false)).toEqual([]);
  });
});
