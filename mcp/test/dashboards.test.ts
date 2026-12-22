import { beforeEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PrismaClient } from '../../app/generated/prisma/index.js';
import { registerTools } from '../src/tools/index.js';
import { dashboardToolsDefaultOn, resolveScope, scopeFromDbEntry, type AuthScope } from '../src/auth.js';
import type { DbApiKeyEntry } from '../src/dbKeys.js';
import { setPrisma } from '../src/db.js';
import { KNOWN_TOOLS } from '../src/server.js';
import { DASHBOARD_TOOLS, dashboardToolEnabled, registerDashboardTools } from '../src/tools/dashboards.js';
import { allowedSources, checkPageDefinition, explainSourceDenial, type AccessRuleRow, type CatalogRow } from '../src/tools/dashboardsPolicy.js';
import { connectClient, createMockPrisma, type MockPrisma } from './helpers.js';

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

const withDefault = async <T>(value: 'on' | 'off', fn: () => Promise<T>): Promise<T> => {
  const before = process.env.MCP_DASHBOARD_TOOLS_DEFAULT;
  process.env.MCP_DASHBOARD_TOOLS_DEFAULT = value;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.MCP_DASHBOARD_TOOLS_DEFAULT;
    else process.env.MCP_DASHBOARD_TOOLS_DEFAULT = before;
  }
};

const dbEntry = (over: Partial<DbApiKeyEntry> = {}): DbApiKeyEntry => ({
  keyId: 1,
  keyHash: 'a'.repeat(64),
  clientId: 12,
  name: 'MCP proyectos Zoe',
  agentCode: 'zoe',
  allCompanies: false,
  companyIds: [3],
  allowedTools: ['proyectos_listar'],
  ...over,
});

describe('registration (explicit grant, default switch off)', () => {
  it('keys without the tools in allowedTools never see them (also unrestricted file keys)', async () => {
    await withDefault('off', async () => {
      const unrestricted = await toolNames(base);
      for (const t of DASHBOARD_TOOLS) expect(unrestricted).not.toContain(t);
      const other = await toolNames({ ...base, allowedTools: ['kronos_list_requests'] });
      for (const t of DASHBOARD_TOOLS) expect(other).not.toContain(t);
    });
  });

  it('a listed tool needs the agent code of the key (the person comes from the agent chat turn)', async () => {
    await withDefault('off', async () => {
      const noAgent = await toolNames({ ...base, allowedTools: ['kronos_list_requests', ...DASHBOARD_TOOLS] });
      for (const t of DASHBOARD_TOOLS) expect(noAgent).not.toContain(t);
      const withAgent = await toolNames({ ...base, agentCode: 'horus', allowedTools: [...DASHBOARD_TOOLS] });
      expect(withAgent).toEqual(expect.arrayContaining([...DASHBOARD_TOOLS]));
    });
  });

  it('dashboard_get (read the definition to edit it) is its own grant', async () => {
    await withDefault('off', async () => {
      const onlySave = await toolNames({ ...base, agentCode: 'horus', allowedTools: ['dashboard_save'] });
      expect(onlySave).not.toContain('dashboard_get');
      const read = await toolNames({ ...base, agentCode: 'horus', allowedTools: ['dashboard_get'] });
      expect(read).toContain('dashboard_get');
      expect(read).not.toContain('dashboard_save');
    });
  });

  it('the tools are known (file keys may list them)', () => {
    for (const t of DASHBOARD_TOOLS) expect(KNOWN_TOOLS.has(t)).toBe(true);
  });
});

describe('default grant (MCP_DASHBOARD_TOOLS_DEFAULT, on unless off)', () => {
  it('the switch is on by default and only off/0/false/no turn it off', () => {
    expect(dashboardToolsDefaultOn({} as NodeJS.ProcessEnv)).toBe(true);
    expect(dashboardToolsDefaultOn({ MCP_DASHBOARD_TOOLS_DEFAULT: 'on' } as NodeJS.ProcessEnv)).toBe(true);
    for (const v of ['off', 'OFF', '0', 'false', 'no']) expect(dashboardToolsDefaultOn({ MCP_DASHBOARD_TOOLS_DEFAULT: v } as NodeJS.ProcessEnv)).toBe(false);
  });

  it('database key with agentCode: get + sources always, save only when the client may write', async () => {
    await withDefault('on', async () => {
      const read = scopeFromDbEntry(dbEntry({ canWrite: false }));
      expect(read.allowedTools).toEqual(['proyectos_listar', 'dashboard_sources_list', 'dashboard_get']);
      const write = scopeFromDbEntry(dbEntry({ canWrite: true }));
      expect(write.allowedTools).toEqual(['proyectos_listar', ...DASHBOARD_TOOLS]);
      // Explicit grants are kept and never duplicated.
      const both = scopeFromDbEntry(dbEntry({ canWrite: true, allowedTools: ['dashboard_get'] }));
      expect(both.allowedTools).toEqual(['dashboard_get', 'dashboard_sources_list', 'dashboard_save']);
    });
  });

  it('database key WITHOUT agentCode: nothing by default and explicit grants are dropped', async () => {
    await withDefault('on', async () => {
      const scope = scopeFromDbEntry(dbEntry({ agentCode: null, canWrite: true, allowedTools: ['kronos_list_requests', ...DASHBOARD_TOOLS] }));
      expect(scope.allowedTools).toEqual(['kronos_list_requests']);
    });
  });

  it('restricted file key with agentCode gets the three tools; without agentCode none', async () => {
    await withDefault('on', async () => {
      const keys = [
        { agent: 'ia-vega', key: 'v'.repeat(40), companyIds: [3], allowedTools: ['kronos_list_requests'], agentCode: 'vega' },
        { agent: 'horus-proyectos', key: 'p'.repeat(40), companyIds: [3], allowedTools: ['kronos_list_requests'] },
      ];
      expect(resolveScope('v'.repeat(40), keys as never)?.allowedTools).toEqual(['kronos_list_requests', ...DASHBOARD_TOOLS]);
      expect(resolveScope('p'.repeat(40), keys as never)?.allowedTools).toEqual(['kronos_list_requests']);
    });
  });

  it('unrestricted historic file keys (horus without agentCode, nancy with agentCode) see the tools', async () => {
    await withDefault('on', async () => {
      for (const scope of [base, { ...base, agent: 'nancy', agentCode: 'jorge' }]) {
        const names = await toolNames(scope);
        expect(names).toEqual(expect.arrayContaining([...DASHBOARD_TOOLS]));
      }
      const restricted = await toolNames({ ...base, agentCode: 'zoe', allowedTools: ['dashboard_get', 'dashboard_sources_list'] });
      expect(restricted).toEqual(expect.arrayContaining(['dashboard_get', 'dashboard_sources_list']));
      expect(restricted).not.toContain('dashboard_save');
    });
  });

  it('switch off: unrestricted keys and database keys stop getting them', async () => {
    await withDefault('off', async () => {
      expect(scopeFromDbEntry(dbEntry({ canWrite: true })).allowedTools).toEqual(['proyectos_listar']);
      const names = await toolNames(base);
      for (const t of DASHBOARD_TOOLS) expect(names).not.toContain(t);
      expect(dashboardToolEnabled(base, 'dashboard_get')).toBe(false);
    });
  });
});

/* ───────────── Behaviour: the person comes from the chat turn; clear Spanish rejections ───────────── */

const JUAN = 'u-juan';
const OTHER = 'u-other';
interface World {
  userId: string;
  active: boolean;
  companies: { id_company: number; company: string }[];
  departments: number[];
  subprocessUrls: string[];
}
let world: World;
let mock: MockPrisma;

function installDb(): void {
  mock = createMockPrisma();
  mock.rawResolvers = [
    (q) => {
      const t = q.text.replace(/\s+/g, ' ');
      if (/FROM \[user\] WHERE id =/.test(t)) {
        return q.values[0] === world.userId ? [{ id: world.userId, email: 'juan@olp.com', name: 'Juan', role: 'user', isActive: world.active }] : [];
      }
      if (/FROM company_user cu INNER JOIN company c/.test(t)) return world.companies;
      if (/FROM department_user WHERE/.test(t)) return world.departments.map((id_department) => ({ id_department }));
      if (/FROM subprocess_user_company suc/.test(t)) {
        return world.subprocessUrls.map((url, i) => ({ id_subprocess: 100 + i, id_company: world.companies[0]?.id_company ?? 3, subprocess_url: url }));
      }
      if (/FROM data_catalog_source/.test(t)) throw new Error('no catalog tables');
      if (/FROM data_source_access WHERE can_view_sensitive/.test(t)) return [];
      if (/FROM data_source_access/.test(t)) {
        return [
          { id_data_source: 1, id_company: null, id_department: null, id_subprocess: null, user_role: null, id_user: null },
          { id_data_source: 2, id_company: 3, id_department: 8, id_subprocess: null, user_role: null, id_user: null },
          { id_data_source: 2, id_company: null, id_department: null, id_subprocess: null, user_role: 'admin', id_user: null },
        ];
      }
      if (/FROM data_source\b/.test(t)) {
        return [
          { id_data_source: 1, source_key: 'my_requests', label: 'Mis solicitudes', description: null, owner_area: 'TI', company_scope: 'viewer', id_company: null, active: true },
          { id_data_source: 2, source_key: 'olp_sales_summary', label: 'Ventas OLP', description: null, owner_area: 'OLP', company_scope: 'viewer', id_company: null, active: true },
        ];
      }
      if (/FROM company WHERE id_company IN/.test(t)) return [{ id: 3, name: 'ONE LATAM PHARMA' }];
      if (/FROM department WHERE id_department IN/.test(t)) return [{ id: 8, name: 'Compras' }];
      if (/FROM subprocess WHERE id_subprocess IN/.test(t)) return [];
      if (/FROM generated_page WHERE id_page =/.test(t)) {
        return [{ id_page: 12, title: 'mi tablero', owner_user_id: JUAN, status: 'active', current_version_id: 30, theme: 'olp' }];
      }
      if (/FROM generated_page_version WHERE id_page =/.test(t)) {
        return [{ id_version: 30, version: 1, spec: 'root = Stack([t])\nt = SourceTable("my_requests", {view: "list"})', created_by_agent: 'zoe', created_at: new Date('2026-12-14T20:00:00Z') }];
      }
      return undefined;
    },
  ];
  setPrisma(mock as unknown as PrismaClient);
}

const ZOE: AuthScope = { agent: 'MCP Zoe', role: 'reader', allCompanies: false, companyIds: [3], agentCode: 'zoe', allowedTools: [...DASHBOARD_TOOLS] };
const TURN = { conversation_id: 15, message_id: 1878 };

async function behaviourClient(opts: { scope?: AuthScope; turnUser?: string; turnError?: Error } = {}) {
  const server = new McpServer({ name: 't', version: '1' });
  const seen: { conv: number; msg: number }[] = [];
  registerDashboardTools(server, {
    scope: opts.scope ?? ZOE,
    audit: noopAudit,
    resolveTurn: async (_scope, conv, msg) => {
      seen.push({ conv, msg });
      if (opts.turnError) throw opts.turnError;
      return { concesion: { idUser: opts.turnUser ?? JUAN } };
    },
  });
  return { client: await connectClient(server), seen };
}

async function call(client: Awaited<ReturnType<typeof connectClient>>, name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return { isError: Boolean(r.isError), text: r.content[0]?.text ?? '' };
}

describe('dashboard tools act for the author of the chat message (conversation_id + message_id)', () => {
  beforeEach(() => {
    world = { userId: JUAN, active: true, companies: [{ id_company: 3, company: 'ONE LATAM PHARMA' }], departments: [1], subprocessUrls: ['/process/my-dashboards'] };
    installDb();
  });

  it('the schema asks for conversation_id and message_id, never an e-mail', async () => {
    const { client } = await behaviourClient();
    const { tools } = await client.listTools();
    for (const t of tools) {
      const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
      expect(props).toEqual(expect.arrayContaining(['conversation_id', 'message_id']));
      expect(props).not.toContain('ownerEmail');
      expect(props).not.toContain('ownerUserId');
    }
    const r = await call(client, 'dashboard_get', { ownerEmail: 'juan@olp.com', pageId: 12 });
    expect(r.isError).toBe(true);
  });

  it('dashboard_get reads the page of the turn author and passes the exact ids to the turn check', async () => {
    const { client, seen } = await behaviourClient();
    const r = await call(client, 'dashboard_get', { ...TURN, pageId: 12 });
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({ pageId: 12, currentVersion: 1 });
    expect(seen).toEqual([{ conv: 15, msg: 1878 }]);
  });

  it('dashboard_get of someone else is rejected', async () => {
    world.userId = OTHER;
    const { client } = await behaviourClient({ turnUser: OTHER });
    const r = await call(client, 'dashboard_get', { ...TURN, pageId: 12 });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toContain('el tablero #12 no existe o no es de la persona que le escribe');
  });

  it('a turn that cannot be verified is rejected with the turn message', async () => {
    const { ProyectosRechazo } = await import('../src/proyectos/nucleo.js');
    const { RECHAZO_TURNO } = await import('../src/proyectos/turno.js');
    const { client } = await behaviourClient({ turnError: new ProyectosRechazo(RECHAZO_TURNO) });
    const r = await call(client, 'dashboard_sources_list', TURN);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Rechazado: No autorizado: no pude comprobar quién le escribe');
  });

  it('sources_list: allowed sources plus deniedSources with the exact missing rule (no data)', async () => {
    const { client } = await behaviourClient();
    const r = await call(client, 'dashboard_sources_list', TURN);
    expect(r.isError).toBe(false);
    const d = JSON.parse(r.text);
    expect(d.sources.map((s: { key: string }) => s.key)).toEqual(['my_requests']);
    expect(d.deniedSources).toEqual([
      {
        key: 'olp_sales_summary',
        label: 'Ventas OLP',
        ownerArea: 'OLP',
        reason: 'a la persona le falta cumplir alguna de estas reglas: (1) departamento "Compras"; (2) rol "admin" (la persona tiene el rol "user")',
        missingRules: ['departamento "Compras"', 'rol "admin" (la persona tiene el rol "user")'],
      },
    ]);
  });

  it('save with a source the person may not use: Spanish rejection naming the source and the rule; nothing written', async () => {
    const { client } = await behaviourClient();
    const r = await call(client, 'dashboard_save', {
      ...TURN,
      pageId: 12,
      title: 'mi tablero',
      definition: 'root = Stack([t])\nt = SourceTable("olp_sales_summary", {groupBy: "product", months: 6})',
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('la persona no tiene permiso a la fuente "Ventas OLP" (olp_sales_summary)');
    expect(r.text).toContain('departamento "Compras"');
    expect(r.text).toContain('Catálogo de datos > acceso de la fuente');
    expect(mock.capturedWrite).toHaveLength(0);
  });

  describe('design guard of dashboard_save', () => {
    const definition = 'root = Stack([s])\ns = SourceStat("olp_sales_summary", {measure: "net_sales", months: 6}, "Venta")';
    /** The person gets the source; SAP history: `rate` ms per month. */
    const withHistory = (rate: number, page?: string) => {
      world.departments = [8];
      mock.rawResolvers = [
        (q) => {
          const t = q.text.replace(/\s+/g, ' ');
          if (/FROM data_catalog_source$/.test(t.trim()) || /FROM data_catalog_row_rule WHERE rule_type/.test(t)) return [];
          if (/FROM sap_endpoints/.test(t)) return [{ id_company: 3 }, { id_company: 9 }];
          if (/FROM dashboard_load_stat/.test(t)) return [{ source_key: 'olp_sales_summary', id_company: 3, ms_per_month: rate }];
          if (/INSERT INTO generated_page \(/.test(t)) return [{ id_page: 77 }];
          if (/INSERT INTO generated_page_version/.test(t)) return [{ id_version: 90 }];
          if (/SELECT v\.spec FROM generated_page p/.test(t)) return page ? [{ spec: page }] : [];
          return undefined;
        },
        ...mock.rawResolvers,
      ];
    };

    it('refuses a heavy page, says why and how to fix it, and writes nothing', async () => {
      withHistory(40_000);
      const { client } = await behaviourClient();
      const r = await call(client, 'dashboard_save', { ...TURN, title: 'Ventas', definition });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('Rechazado: el tablero no se guardó porque es demasiado pesado. La primera carga tardaría unos 4 minutos');
      expect(r.text).toContain('Ventas OLP (1 empresa × 6 meses');
      expect(mock.capturedWrite).toHaveLength(0);
    });

    it('answers with the estimate, and with a warning when the page is slow', async () => {
      withHistory(15_000);
      const { client } = await behaviourClient();
      const r = await call(client, 'dashboard_save', { ...TURN, title: 'Ventas', definition });
      expect(r.isError).toBe(false);
      expect(JSON.parse(r.text)).toMatchObject({
        pageId: 77,
        firstLoad: { estimatedSeconds: 90, level: 'warning', measured: true, sources: [{ source: 'olp_sales_summary', companies: 1, months: 6 }] },
        warning: expect.stringContaining('La primera carga tardaría'),
      });
    });

    it('a page that was already heavy may be edited while it does not get heavier', async () => {
      withHistory(40_000, definition);
      const { client } = await behaviourClient();
      const same = await call(client, 'dashboard_save', { ...TURN, pageId: 12, title: 'Ventas', definition });
      expect(same.text).not.toContain('demasiado pesado');
      const more = await call(client, 'dashboard_save', { ...TURN, pageId: 12, title: 'Ventas', definition: definition.replace('6}', '9}') });
      expect(more.text).toContain('demasiado pesado');
    });
  });

  it('missing "Mis tableros" names the subprocess and the company', async () => {
    world.subprocessUrls = [];
    const { client } = await behaviourClient();
    const r = await call(client, 'dashboard_sources_list', TURN);
    expect(r.text).toContain('a la persona le falta el subproceso Mis tableros (/process/my-dashboards) en su empresa (ONE LATAM PHARMA)');
  });

  it('a person outside the key companies: the rejection names her companies', async () => {
    world.companies = [{ id_company: 9, company: 'KELAB' }];
    const { client } = await behaviourClient();
    const r = await call(client, 'dashboard_sources_list', TURN);
    expect(r.text).toContain('la llave de este asistente no incluye ninguna empresa de la persona (empresas de la persona: KELAB)');
  });
});

describe('explainSourceDenial (pure)', () => {
  const names = { companies: new Map([[3, 'OLP']]), departments: new Map([[8, 'Compras']]), subprocesses: new Map([[127, 'Gestión comercial']]) };
  const facts = { userId: 'u', role: 'user', companyIds: [8], departmentIds: [1], subprocesses: [] };
  const row = (over: Partial<CatalogRow> = {}): CatalogRow => ({ id_data_source: 2, source_key: 'olp_sales_summary', label: 'Ventas', description: null, owner_area: 'OLP', company_scope: 'viewer', id_company: null, active: true, ...over });
  const rule = (over: Partial<AccessRuleRow> = {}): AccessRuleRow => ({ id_data_source: 2, id_company: null, id_department: null, id_subprocess: null, user_role: null, id_user: null, ...over });

  it('fixed company source', () => {
    expect(explainSourceDenial(row({ company_scope: 'fixed', id_company: 3 }), [rule()], facts, names)?.reason).toBe(
      'la fuente es solo de la empresa "OLP" y la persona no pertenece a esa empresa'
    );
  });
  it('no rules at all', () => {
    expect(explainSourceDenial(row(), [], facts, names)?.reason).toContain('no tiene reglas de acceso');
  });
  it('one rule: company + subprocess; another user rule never names the person', () => {
    expect(explainSourceDenial(row(), [rule({ id_company: 3, id_subprocess: 127 })], facts, names)?.reason).toBe(
      'a la persona le falta: empresa "OLP" y subproceso "Gestión comercial" en la empresa "OLP"'
    );
    expect(explainSourceDenial(row(), [rule({ id_user: 'someone' }), rule({ id_user: 'another' })], facts, names)?.reason).toBe(
      'a la persona le falta: usuario: la fuente está habilitada solo para personas específicas y ella no está incluida'
    );
    expect(
      explainSourceDenial(row(), [rule({ id_department: 8 }), rule({ id_user: 'someone' }), rule({ id_user: 'another' })], facts, names)?.missingRules
    ).toEqual(['departamento "Compras"', 'usuario: la fuente está habilitada solo para personas específicas y ella no está incluida']);
  });
  it('allowed, inactive or unknown sources are not explained', () => {
    expect(explainSourceDenial(row(), [rule()], facts, names)).toBeNull();
    expect(explainSourceDenial(row({ active: false }), [], facts, names)).toBeNull();
    expect(explainSourceDenial(row({ source_key: 'payroll_secret' }), [], facts, names)).toBeNull();
  });
});

describe('page policy', () => {
  const ok = 'root = Stack([a, b])\na = SourceStat("my_requests", {view: "list"}, "Abiertas")\nb = SourceChart("my_requests", {view: "by_month"}, "line", "Por mes")';
  const allowed = new Set(['my_requests']);

  it('accepts a definition with allowed sources', () => {
    expect(checkPageDefinition(ok, allowed)).toMatchObject({ ok: true, sourceKeys: ['my_requests'], dateRange: null });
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
