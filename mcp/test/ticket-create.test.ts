/**
 * kronos_create_ticket (2026-12-16): help-desk case on behalf of the person of the turn.
 * No real database: a fake transaction answers each query by its SQL text.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AuthScope } from '../src/auth.js';
import { dbClientGetsDefaultDashboardSave, scopeFromDbEntry, toolRequiresAgentCode } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { ProyectosRechazo } from '../src/proyectos/nucleo.js';
import { KNOWN_TOOLS } from '../src/server.js';
import {
  agentTicketMarker,
  buildConfirmationEmail,
  buildTicketDescription,
  classificationProblem,
  createTicket,
  createTicketInTx,
  sendConfirmationEmail,
  TICKET_CREATE_TOOL,
  TICKET_DAILY_LIMIT,
  ticketCreateEnabled,
  TicketRejection,
  type TicketCreateArgs,
} from '../src/tools/ticketCreate.js';

const scope = (over: Partial<AuthScope> = {}): AuthScope => ({
  agent: 'dylon',
  role: 'reader',
  allCompanies: false,
  companyIds: [1, 2],
  allowedTools: [TICKET_CREATE_TOOL],
  agentCode: 'dylon',
  ...over,
});

const args = (over: Partial<TicketCreateArgs> = {}): TicketCreateArgs => ({
  conversation_id: 11,
  message_id: 22,
  companyId: 1,
  requestType: 'Incidente',
  priority: 'Media',
  site: 'Administrativa',
  subject: 'VPN no conecta',
  description: 'Desde esta mañana la VPN no conecta en el portátil.',
  categoryId: 4,
  subcategoryId: 40,
  activityId: 400,
  departmentId: 7,
  ...over,
});

interface Scenario {
  lock?: number;
  user?: unknown[];
  memberships?: { id_company_user: number; id_company: number; company: string }[];
  allCu?: { id_company_user: number }[];
  counts?: { category: number; sub: number; act: number; dep: number }[];
  tech?: unknown[];
  today?: number;
  dup?: unknown[];
}

function fakeTx(s: Scenario = {}) {
  const calls: { text: string; values: unknown[] }[] = [];
  const answer = (q: { strings: readonly string[]; values: unknown[] }) => {
    const text = q.strings.join('?').replace(/\s+/g, ' ');
    calls.push({ text, values: q.values });
    if (/sp_getapplock/.test(text)) return [{ r: s.lock ?? 0 }];
    if (/FROM \[user\] u WHERE u\.id/.test(text)) return s.user ?? [{ email: 'qa.chat@gsslatam.com', isActive: true, role: 'user' }];
    if (/FROM company_user cu INNER JOIN company c/.test(text))
      return s.memberships ?? [{ id_company_user: 50, id_company: 1, company: 'GSS' }];
    if (/SELECT cu\.id_company_user FROM company_user cu WHERE/.test(text)) return s.allCu ?? [{ id_company_user: 50 }, { id_company_user: 90 }];
    if (/AS category, \(SELECT COUNT\(1\) FROM subcategory/.test(text)) return s.counts ?? [{ category: 1, sub: 1, act: 1, dep: 1 }];
    if (/FROM subprocess_user_company suc/.test(text)) return s.tech ?? [{ id_subprocess_user_company: 149, name: 'Técnico Uno' }];
    if (/SELECT COUNT\(1\) AS n FROM \[case\]/.test(text)) return [{ n: s.today ?? 0 }];
    if (/SELECT TOP 1 cs\.id_case FROM \[case\]/.test(text)) return s.dup ?? [];
    if (/INSERT INTO \[case\]/.test(text)) return [{ id_case: 9001, creation_date: new Date('2026-12-16T22:00:00Z') }];
    if (/SELECT TOP 1 category FROM category/.test(text)) return [{ category: 'Redes', subcategory: 'VPN', activity: 'Conexión', department: 'Tecnología' }];
    return [];
  };
  const tx = {
    $queryRaw: vi.fn(async (q: never) => answer(q)),
    $executeRaw: vi.fn(async (q: never) => {
      answer(q);
      return 1;
    }),
  };
  return { tx: tx as never, calls };
}

const person = { idUser: 'u-qa', name: 'QA Chat' };
const agent = { code: 'dylon', name: 'Dylon' };

describe('kronos_create_ticket: registration and keys', () => {
  it('is known, needs agentCode and an explicit grant', () => {
    expect(KNOWN_TOOLS.has(TICKET_CREATE_TOOL)).toBe(true);
    expect(toolRequiresAgentCode(TICKET_CREATE_TOOL)).toBe(true);
    expect(ticketCreateEnabled(scope())).toBe(true);
    expect(ticketCreateEnabled(scope({ agentCode: undefined }))).toBe(false);
    expect(ticketCreateEnabled(scope({ allowedTools: undefined }))).toBe(false);
    expect(ticketCreateEnabled(scope({ allowedTools: ['kronos_list_tickets'] }))).toBe(false);
  });

  it('config rejects a file key that allows it without agentCode', () => {
    const keys = JSON.stringify([{ agent: 'a', key: 'k'.repeat(32), companyIds: [1], allowedTools: [TICKET_CREATE_TOOL] }]);
    expect(() => loadConfig({ MCP_API_KEYS: keys } as NodeJS.ProcessEnv)).toThrow(/agentCode/);
  });

  it('a database client in write mode with ONLY narrow writes gets no default dashboard_save', () => {
    expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools: [TICKET_CREATE_TOOL] })).toBe(false);
    expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools: [TICKET_CREATE_TOOL, 'kronos_add_note'] })).toBe(true);
    expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools: [] })).toBe(true);
    expect(dbClientGetsDefaultDashboardSave({ canWrite: false, writeTools: [] })).toBe(false);

    const dylon = scopeFromDbEntry({
      keyId: 1,
      keyHash: 'h',
      clientId: 25,
      name: 'Dylon',
      agentCode: 'dylon',
      allCompanies: false,
      companyIds: [1],
      allowedTools: ['kronos_list_tickets', TICKET_CREATE_TOOL],
      canWrite: true,
      writeTools: [TICKET_CREATE_TOOL],
    });
    expect(dylon.allowedTools).toContain(TICKET_CREATE_TOOL);
    expect(dylon.allowedTools).not.toContain('dashboard_save');
  });

  it('with the dashboard default ON, Dylon gets the dashboard reads but not dashboard_save', () => {
    const before = process.env.MCP_DASHBOARD_TOOLS_DEFAULT;
    process.env.MCP_DASHBOARD_TOOLS_DEFAULT = 'on';
    try {
      const entry = {
        keyId: 1,
        keyHash: 'h',
        clientId: 25,
        name: 'Dylon',
        agentCode: 'dylon',
        allCompanies: false,
        companyIds: [1],
        allowedTools: ['kronos_list_tickets', TICKET_CREATE_TOOL],
        canWrite: true,
      };
      const narrow = scopeFromDbEntry({ ...entry, writeTools: [TICKET_CREATE_TOOL] }).allowedTools ?? [];
      expect(narrow).toEqual(expect.arrayContaining(['dashboard_get', 'dashboard_sources_list', TICKET_CREATE_TOOL]));
      expect(narrow).not.toContain('dashboard_save');
      // A general writer keeps the old behaviour.
      expect(scopeFromDbEntry({ ...entry, writeTools: [TICKET_CREATE_TOOL, 'kronos_add_note'] }).allowedTools).toContain('dashboard_save');
    } finally {
      if (before === undefined) delete process.env.MCP_DASHBOARD_TOOLS_DEFAULT;
      else process.env.MCP_DASHBOARD_TOOLS_DEFAULT = before;
    }
  });

  it('a database client without agentCode loses it', () => {
    const s = scopeFromDbEntry({ keyId: 1, keyHash: 'h', clientId: 9, name: 'x', agentCode: null, allCompanies: false, companyIds: [1], allowedTools: [TICKET_CREATE_TOOL] });
    expect(s.allowedTools).toEqual([]);
  });
});

describe('kronos_create_ticket: pure rules', () => {
  it('classification messages mirror validarClasificacion', () => {
    expect(classificationProblem({ category: 1, sub: 1, act: 1, dep: 1 })).toBeNull();
    expect(classificationProblem({ category: 0, sub: 0, act: 0, dep: 0 })).toBe('La categoría no existe.');
    expect(classificationProblem({ category: 1, sub: 0, act: 1, dep: 1 })).toMatch(/subcategoría no pertenece/);
    expect(classificationProblem({ category: 1, sub: 1, act: 0, dep: 1 })).toMatch(/actividad no pertenece/);
    expect(classificationProblem({ category: 1, sub: 1, act: 1, dep: 0 })).toMatch(/departamento no existe/);
  });

  it('the description keeps the text and ends with the agent marker', () => {
    const d = buildTicketDescription('  Falla\r\nde red  ', 'Dylon', 'DYLON', 'QA Chat');
    expect(d.startsWith('Falla\nde red')).toBe(true);
    expect(d.endsWith(agentTicketMarker('dylon'))).toBe(true);
    expect(d).toContain('a pedido de QA Chat');
  });
});

describe('kronos_create_ticket: transaction', () => {
  it('creates the case and its classification with the person as requester', async () => {
    const { tx, calls } = fakeTx();
    const r = await createTicketInTx(tx, scope(), person, agent, args({ technicianEmail: 'tec@gsslatam.com' }));
    expect(r.status).toBe('created');
    if (r.status !== 'created') return;
    expect(r.id_case).toBe(9001);
    expect(r.company).toEqual({ id_company: 1, company: 'GSS' });
    expect(r.technician).toBe('Técnico Uno');
    const insert = calls.find((c) => /INSERT INTO \[case\]/.test(c.text))!;
    // description, subject, technician, requester (company_user), site, department, type, priority, company, email
    expect(insert.values[1]).toBe('VPN no conecta');
    expect(insert.values[2]).toBe(149);
    expect(insert.values[3]).toBe(50);
    expect(insert.values[8]).toBe(1);
    expect(insert.values[9]).toBe('qa.chat@gsslatam.com');
    expect(String(insert.values[0])).toContain('[agente:dylon]');
    const cat = calls.find((c) => /INSERT INTO category_case/.test(c.text))!;
    expect(cat.values).toEqual([9001, 4, 40, 400]);
    // The lock comes first.
    expect(calls[0]!.text).toMatch(/sp_getapplock/);
  });

  it('without a technician the case stays unassigned (NULL)', async () => {
    const { tx, calls } = fakeTx();
    await createTicketInTx(tx, scope(), person, agent, args());
    expect(calls.find((c) => /INSERT INTO \[case\]/.test(c.text))!.values[2]).toBeNull();
    expect(calls.some((c) => /FROM subprocess_user_company/.test(c.text))).toBe(false);
  });

  it('asks for the company when the person has several and none was given', async () => {
    const { tx, calls } = fakeTx({
      memberships: [
        { id_company_user: 50, id_company: 1, company: 'GSS' },
        { id_company_user: 51, id_company: 2, company: 'FARMALOGICA' },
      ],
    });
    const r = await createTicketInTx(tx, scope(), person, agent, args({ companyId: undefined }));
    expect(r.status).toBe('choose_company');
    expect(calls.some((c) => /INSERT/.test(c.text))).toBe(false);
  });

  it('uses the only company when none was given', async () => {
    const { tx } = fakeTx();
    const r = await createTicketInTx(tx, scope(), person, agent, args({ companyId: undefined }));
    expect(r.status === 'created' && r.company.id_company).toBe(1);
  });

  it('rejects a company the person does not belong to', async () => {
    const { tx } = fakeTx();
    await expect(createTicketInTx(tx, scope(), person, agent, args({ companyId: 2 }))).rejects.toThrow(/no pertenece a esa empresa/);
  });

  it('rejects a person without companies in scope, inactive people and suppliers', async () => {
    await expect(createTicketInTx(fakeTx({ memberships: [] }).tx, scope(), person, agent, args())).rejects.toThrow(TicketRejection);
    await expect(createTicketInTx(fakeTx({ user: [{ email: 'x@y.com', isActive: false, role: 'user' }] }).tx, scope(), person, agent, args())).rejects.toThrow(/no está activa/);
    await expect(createTicketInTx(fakeTx({ user: [{ email: 'x@y.com', isActive: true, role: 'supplier' }] }).tx, scope(), person, agent, args())).rejects.toThrow(/no está activa/);
  });

  it('rejects an incoherent classification before writing', async () => {
    const { tx, calls } = fakeTx({ counts: [{ category: 1, sub: 1, act: 0, dep: 1 }] });
    await expect(createTicketInTx(tx, scope(), person, agent, args())).rejects.toThrow(/actividad no pertenece/);
    expect(calls.some((c) => /INSERT/.test(c.text))).toBe(false);
  });

  it('rejects a technician outside the help-desk roster', async () => {
    const { tx } = fakeTx({ tech: [] });
    await expect(createTicketInTx(tx, scope(), person, agent, args({ technicianEmail: 'nadie@gsslatam.com' }))).rejects.toThrow(/no es de la mesa de ayuda/);
  });

  it('enforces the daily cap per person', async () => {
    const { tx, calls } = fakeTx({ today: TICKET_DAILY_LIMIT });
    await expect(createTicketInTx(tx, scope(), person, agent, args())).rejects.toThrow(/tope de 30/);
    const count = calls.find((c) => /SELECT COUNT\(1\) AS n FROM \[case\]/.test(c.text))!;
    expect(count.values).toContain('%[[]agente:dylon]%');
    expect(count.values).toEqual(expect.arrayContaining([50, 90]));
  });

  it('refuses the same subject of the same person within 10 minutes', async () => {
    const { tx, calls } = fakeTx({ dup: [{ id_case: 8999 }] });
    await expect(createTicketInTx(tx, scope(), person, agent, args({ subject: '  VPN   NO conecta ' }))).rejects.toThrow(/#8999/);
    expect(calls.find((c) => /SELECT TOP 1 cs\.id_case/.test(c.text))!.values).toContain('vpn no conecta');
    expect(calls.some((c) => /INSERT/.test(c.text))).toBe(false);
  });

  it('refuses when the per-person lock is not granted', async () => {
    const { tx } = fakeTx({ lock: -1 });
    await expect(createTicketInTx(tx, scope(), person, agent, args())).rejects.toThrow(/otra creación/);
  });
});

describe('kronos_create_ticket: person of the turn and confirmation', () => {
  const turn = vi.fn(async () => ({ agente: { code: 'dylon', display_name: 'Dylon' } as never, concesion: { idUser: 'u-qa', persona: 'QA Chat' } as never }));

  it('resolves the person from the message, writes and notifies', async () => {
    const { tx } = fakeTx();
    const notify = vi.fn(async () => ({ sent: true, status: 200 }));
    const out = await createTicket(scope(), args(), { resolveTurn: turn, runInTx: async (fn) => fn(tx), notify });
    expect(turn).toHaveBeenCalledWith(expect.objectContaining({ agentCode: 'dylon' }), 11, 22);
    expect(out.result.status).toBe('created');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(out.email).toEqual({ sent: true, status: 200 });
  });

  it('a turn that cannot be verified is a rejection and nothing is written', async () => {
    const runInTx = vi.fn();
    const bad = vi.fn(async () => {
      throw new ProyectosRechazo('No autorizado: no pude comprobar quién le escribe.');
    });
    await expect(createTicket(scope(), args(), { resolveTurn: bad, runInTx: runInTx as never })).rejects.toThrow(TicketRejection);
    expect(runInTx).not.toHaveBeenCalled();
  });

  it('a company outside the key scope is rejected before the turn', async () => {
    await expect(createTicket(scope(), args({ companyId: 9 }), { resolveTurn: turn })).rejects.toThrow(/fuera del alcance/);
  });

  it('builds the confirmation email for the requester', () => {
    const mail = buildConfirmationEmail(
      {
        status: 'created',
        id_case: 9001,
        company: { id_company: 1, company: 'GSS' },
        requester: { name: 'QA Chat', email: 'qa.chat@gsslatam.com' },
        subject: 'VPN no conecta',
        requestType: 'Incidente',
        priority: 'Media',
        site: 'Administrativa',
        category: 'Redes',
        subcategory: 'VPN',
        activity: 'Conexión',
        department: 'Tecnología',
        technician: null,
        created_at: '2026-12-16T22:00:00.000Z',
      },
      'Dylon <script>'
    );
    expect(mail.userEmail).toBe('qa.chat@gsslatam.com');
    expect(mail.title).toBe('Caso #9001 registrado - VPN no conecta');
    expect(mail.table[0]!['Fecha de Creación']).toBe('2026-12-16');
    expect(mail.outro).toContain('Dylon &lt;script&gt;');
  });

  it('sends through the app mail service, or explains why not', async () => {
    const created = {
      status: 'created' as const,
      id_case: 1,
      company: { id_company: 1, company: 'GSS' },
      requester: { name: 'QA', email: 'qa@gsslatam.com' },
      subject: 's',
      requestType: 'Incidente',
      priority: 'Baja',
      site: 'Planta',
      category: null,
      subcategory: null,
      activity: null,
      department: null,
      technician: null,
      created_at: null,
    };
    expect(await sendConfirmationEmail(created, 'Dylon', { base: null })).toEqual({ sent: false, reason: expect.stringMatching(/no configurado/) });
    const fetchImpl = vi.fn(async () => new Response('ok', { status: 200 }));
    expect(await sendConfirmationEmail(created, 'Dylon', { base: 'http://mail.local', fetchImpl: fetchImpl as never })).toEqual({ sent: true, status: 200 });
    expect(fetchImpl).toHaveBeenCalledWith('http://mail.local/sapsend/sendMessage', expect.objectContaining({ method: 'POST' }));
    const failing = vi.fn(async () => {
      throw new Error('down');
    });
    expect((await sendConfirmationEmail(created, 'Dylon', { base: 'http://mail.local', fetchImpl: failing as never })).sent).toBe(false);
  });
});
