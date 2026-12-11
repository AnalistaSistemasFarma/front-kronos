import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools/index.js';
import type { AuthScope } from '../src/auth.js';
import { KNOWN_TOOLS } from '../src/server.js';
import { DASHBOARD_TOOLS } from '../src/tools/dashboards.js';
import { allowedSources, checkPageDefinition, type AccessRuleRow, type CatalogRow } from '../src/tools/dashboardsPolicy.js';
import { connectClient } from './helpers.js';

/** "Mis tableros" tools (2026-12-10): per-key registration and the page policy. */

const noopAudit = { log: async () => {} };
const base: AuthScope = { agent: 'horus', role: 'reader', allCompanies: false, companyIds: [8] };

async function toolNames(scope: AuthScope): Promise<string[]> {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTools(server, { scope, audit: noopAudit, maxPageSize: 200, defaultPageSize: 50 });
  const client = await connectClient(server);
  const { tools } = await client.listTools();
  return tools.map((t) => t.name);
}

describe('registration', () => {
  it('keys without the tools in allowedTools never see them (also unrestricted file keys)', async () => {
    const unrestricted = await toolNames(base);
    for (const t of DASHBOARD_TOOLS) expect(unrestricted).not.toContain(t);
    const other = await toolNames({ ...base, allowedTools: ['kronos_list_requests'] });
    for (const t of DASHBOARD_TOOLS) expect(other).not.toContain(t);
  });

  it('dashboard_save needs the agent code of the key', async () => {
    const noAgent = await toolNames({ ...base, allowedTools: [...DASHBOARD_TOOLS] });
    expect(noAgent).toContain('dashboard_sources_list');
    expect(noAgent).not.toContain('dashboard_save');
    const withAgent = await toolNames({ ...base, agentCode: 'horus', allowedTools: [...DASHBOARD_TOOLS] });
    expect(withAgent).toEqual(expect.arrayContaining([...DASHBOARD_TOOLS]));
  });

  it('dashboard_get (read the definition to edit it) is its own grant', async () => {
    const onlySave = await toolNames({ ...base, agentCode: 'horus', allowedTools: ['dashboard_save'] });
    expect(onlySave).not.toContain('dashboard_get');
    const read = await toolNames({ ...base, allowedTools: ['dashboard_get'] });
    expect(read).toContain('dashboard_get');
    expect(read).not.toContain('dashboard_save');
  });

  it('the tools are known (file keys may list them)', () => {
    for (const t of DASHBOARD_TOOLS) expect(KNOWN_TOOLS.has(t)).toBe(true);
  });
});

describe('page policy', () => {
  const ok = 'root = Stack([a, b])\na = SourceStat("my_requests", {view: "list"}, "Abiertas")\nb = SourceChart("my_requests", {view: "by_month"}, "line", "Por mes")';
  const allowed = new Set(['my_requests']);

  it('accepts a definition with allowed sources', () => {
    expect(checkPageDefinition(ok, allowed)).toEqual({ ok: true, sourceKeys: ['my_requests'] });
  });

  it('rejects static data, unknown components and Query', () => {
    expect(checkPageDefinition('root = Stack([t])\nt = DataTable(["a"], [["x"]])', allowed)).toMatchObject({ ok: false, status: 400 });
    expect(checkPageDefinition('root = Stack([t])\nt = Iframe("x")', allowed)).toMatchObject({ ok: false, status: 400 });
    expect(checkPageDefinition('q = Query("x")\nroot = Stack([t])\nt = SourceTable("my_requests")', allowed)).toMatchObject({ ok: false });
  });

  it('a source the owner may not use is a 403; bad params are a 400', () => {
    expect(checkPageDefinition('root = Stack([t])\nt = SourceTable("olp_sales_summary")', allowed)).toMatchObject({ ok: false, status: 403 });
    expect(checkPageDefinition('root = Stack([t])\nt = SourceTable("my_requests", {userId: "x"})', allowed)).toMatchObject({ ok: false, status: 400 });
  });

  it('access rules: fixed company and department', () => {
    const catalog: CatalogRow[] = [
      { id_data_source: 1, source_key: 'my_requests', label: 'a', description: null, owner_area: 'TI', company_scope: 'viewer', id_company: null, active: true },
      { id_data_source: 2, source_key: 'olp_sales_summary', label: 'b', description: null, owner_area: 'OLP', company_scope: 'fixed', id_company: 3, active: true },
      { id_data_source: 3, source_key: 'payroll_secret', label: 'c', description: null, owner_area: 'TH', company_scope: 'viewer', id_company: null, active: true },
    ];
    const rules: AccessRuleRow[] = [
      { id_data_source: 1, id_company: null, id_department: null, id_subprocess: null, user_role: null, id_user: null },
      { id_data_source: 2, id_company: 3, id_department: 8, id_subprocess: null, user_role: null, id_user: null },
      { id_data_source: 3, id_company: null, id_department: null, id_subprocess: null, user_role: null, id_user: null },
    ];
    const facts = (companyIds: number[], departmentIds: number[]) => ({ userId: 'u', role: 'user', companyIds, departmentIds, subprocesses: [] });
    // payroll_secret has no resolver in code: never offered.
    expect(allowedSources(catalog, rules, facts([8], [8])).map((c) => c.source_key)).toEqual(['my_requests']);
    expect(allowedSources(catalog, rules, facts([3], [8])).map((c) => c.source_key)).toEqual(['my_requests', 'olp_sales_summary']);
    expect(allowedSources(catalog, rules, facts([3], [1])).map((c) => c.source_key)).toEqual(['my_requests']);
  });
});
