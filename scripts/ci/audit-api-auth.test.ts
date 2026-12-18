import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditRoutes, classifyRouteSource, compareWithBaseline, isPermissionCallName } from './audit-api-auth.mjs';

describe('isPermissionCallName', () => {
  it('accepts permission helpers', () => {
    for (const name of [
      'canViewHelpdeskDashboard',
      'hasSystemMetricsAccess',
      'requireApiClientAdmin',
      'guardProject',
      'getSgcAccessForUser',
      'getArtsTraceabilityCompanyIds',
      'checkAdminPrivileges',
      'puedeVerRespuestasSst',
    ]) {
      expect(isPermissionCallName(name), name).toBe(true);
    }
  });

  it('rejects plain utilities', () => {
    for (const name of ['getServerSession', 'has', 'ensureCaseCreated', 'readJsonBody', 'requireParam', 'checkFields']) {
      expect(isPermissionCallName(name), name).toBe(false);
    }
  });
});

describe('classifyRouteSource', () => {
  it('session only', () => {
    const src = `const session = await getServerSession(authOptions); if (!session?.user?.email) return 401;`;
    expect(classifyRouteSource(src).kind).toBe('session-only');
  });

  it('permission helper', () => {
    const src = `const session = await getServerSession(authOptions);
      if (!(await canViewHelpdeskDashboard(session.user.email))) return 403;`;
    expect(classifyRouteSource(src).kind).toBe('permission');
  });

  it('direct subprocess query', () => {
    expect(classifyRouteSource('prisma.subprocessUserCompany.findFirst({})').kind).toBe('permission');
  });

  it('nothing at all', () => {
    expect(classifyRouteSource('export async function GET() { return Response.json([]); }').kind).toBe('none');
  });

  it('comments do not count', () => {
    expect(classifyRouteSource('// canViewHelpdeskDashboard(email)\nexport async function GET() {}').kind).toBe('none');
  });

  it('annotation', () => {
    expect(classifyRouteSource('// api-auth-audit: public health probe\nexport function GET() {}').kind).toBe('annotated');
  });
});

describe('auditRoutes follows helpers imported from the repo', () => {
  it('detects the permission inside a module context helper', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'audit-api-auth-'));
    mkdirSync(path.join(root, 'app/api/mod/_lib'), { recursive: true });
    mkdirSync(path.join(root, 'app/api/mod/a'), { recursive: true });
    mkdirSync(path.join(root, 'app/api/mod/b'), { recursive: true });
    writeFileSync(
      path.join(root, 'app/api/mod/_lib/context.ts'),
      `export async function getModContext(req) {
  const session = await getServerSession();
  return getModAccessForUser(session.user.email);
}
export async function readJson(req) {
  return req.json();
}
`
    );
    writeFileSync(
      path.join(root, 'app/api/mod/a/route.ts'),
      `import { getModContext } from '../_lib/context';\nexport async function GET(req) { await getModContext(req); }\n`
    );
    writeFileSync(
      path.join(root, 'app/api/mod/b/route.ts'),
      `import { readJson } from '../_lib/context';\nexport async function POST(req) { await readJson(req); }\n`
    );
    const results = auditRoutes(path.join(root, 'app/api'), root);
    expect(results.map((r: { route: string; kind: string }) => [r.route, r.kind])).toEqual([
      ['app/api/mod/a/route.ts', 'permission'],
      ['app/api/mod/b/route.ts', 'none'],
    ]);
  });
});

describe('compareWithBaseline', () => {
  it('fails only on new findings and lists fixed ones', () => {
    const results = [
      { route: 'app/api/old/route.ts', kind: 'session-only' },
      { route: 'app/api/new/route.ts', kind: 'none' },
      { route: 'app/api/ok/route.ts', kind: 'permission' },
    ];
    const baseline = new Map([
      ['app/api/old/route.ts', 'session-only'],
      ['app/api/ok/route.ts', 'session-only'],
    ]);
    const { newFindings, fixed } = compareWithBaseline(results, baseline);
    expect(newFindings.map((r: { route: string }) => r.route)).toEqual(['app/api/new/route.ts']);
    expect(fixed).toEqual(['app/api/ok/route.ts']);
  });
});
