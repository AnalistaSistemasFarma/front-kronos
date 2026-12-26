import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FULL_SHARDS, planE2e, routeSegments } from './e2e-plan.mjs';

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
