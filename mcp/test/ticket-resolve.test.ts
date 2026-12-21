/**
 * kronos_resolve_ticket (2026-12-21): help-desk case resolution on behalf of the person of the turn.
 * No real database: a fake transaction answers each query by its SQL text.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AuthScope } from '../src/auth.js';
import { dbClientGetsDefaultDashboardSave, scopeFromDbEntry, toolRequiresAgentCode } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { ProyectosRechazo } from '../src/proyectos/nucleo.js';
import { KNOWN_TOOLS } from '../src/server.js';
import { TICKET_CREATE_TOOL } from '../src/tools/ticketCreate.js';
import {
  buildResolutionEmail,
  buildResolutionText,
  criticalFieldsProblem,
  resolveTicket,
  resolveTicketInTx,
  sendResolutionEmail,
  TICKET_RESOLVE_TOOL,
  ticketResolveEnabled,
  TicketResolveRejection,
  type CaseRow,
  type TicketResolveArgs,
  type TicketResolveResult,
} from '../src/tools/ticketResolve.js';

const scope = (over: Partial<AuthScope> = {}): AuthScope => ({
  agent: 'dylon',
  role: 'reader',
  allCompanies: false,
  companyIds: [1, 2],
  allowedTools: [TICKET_RESOLVE_TOOL],
  agentCode: 'dylon',
  ...over,
});

const args = (over: Partial<TicketResolveArgs> = {}): TicketResolveArgs => ({
  conversation_id: 11,
  message_id: 22,
  ticketId: 420,
  solutionNote: 'Se reinició el servicio de VPN y el usuario ya conecta.',
  ...over,
});

const openCase = (over: Partial<CaseRow> = {}): CaseRow => ({
  id_case: 420,
  subject_case: 'VPN no conecta',
  id_status_case: 1,
  status: 'Abierto',
  company: 1,
  company_name: 'GSS',
  id_technical: 149,
  priority: 'Media',
  email: 'contacto@gsslatam.com',
  creation_date: new Date('2026-12-16T22:00:00Z'),
  id_category: 4,
  id_subcategory: 40,
  id_activity: 400,
  activity: 'Conexión',
  department: 'Tecnología',
  requester_email: 'QA.Chat@gsslatam.com',
  ...over,
});

interface Scenario {
  user?: unknown[];
  cases?: CaseRow[];
  roster?: { id_subprocess_user_company: number; id_company: number }[];
  updated?: unknown[];
}

function fakeTx(s: Scenario = {}) {
  const calls: { text: string; values: unknown[] }[] = [];
  const answer = (q: { strings: readonly string[]; values: unknown[] }) => {
    const text = q.strings.join('?').replace(/\s+/g, ' ');
    calls.push({ text, values: q.values });
    if (/FROM \[user\] u WHERE u\.id/.test(text)) return s.user ?? [{ email: 'tecnico@gsslatam.com', isActive: true, role: 'user' }];
    if (/FROM \[case\] c WITH \(UPDLOCK, ROWLOCK\)/.test(text)) return s.cases ?? [openCase()];
    if (/WHERE suc\.id_subprocess = \? AND cu\.id_user/.test(text)) return s.roster ?? [{ id_subprocess_user_company: 777, id_company: 1 }];
    if (/^ UPDATE \[case\]/.test(text)) return s.updated ?? [{ end_date: new Date('2026-12-21T15:00:00Z') }];
    if (/SELECT TOP 1 u\.name FROM subprocess_user_company/.test(text)) return [{ name: 'Técnico Uno' }];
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

const person = { idUser: 'u-tech', name: 'Miguel Rojas' };
const agent = { code: 'dylon', name: 'Dylon' };
const wrote = (calls: { text: string }[]) => calls.some((c) => /UPDATE \[case\]|INSERT INTO notifications/.test(c.text));

describe('kronos_resolve_ticket: registration and keys', () => {
  it('is known, needs agentCode and its own explicit grant (not create_ticket, not reads)', () => {
    expect(KNOWN_TOOLS.has(TICKET_RESOLVE_TOOL)).toBe(true);
    expect(toolRequiresAgentCode(TICKET_RESOLVE_TOOL)).toBe(true);
    expect(ticketResolveEnabled(scope())).toBe(true);
    expect(ticketResolveEnabled(scope({ agentCode: undefined }))).toBe(false);
    expect(ticketResolveEnabled(scope({ allowedTools: undefined }))).toBe(false);
    expect(ticketResolveEnabled(scope({ allowedTools: [TICKET_CREATE_TOOL, 'kronos_get_ticket', 'kronos_list_tickets'] }))).toBe(false);
  });

  it('config rejects a file key that allows it without agentCode', () => {
    const keys = JSON.stringify([{ agent: 'a', key: 'k'.repeat(32), companyIds: [1], allowedTools: [TICKET_RESOLVE_TOOL] }]);
    expect(() => loadConfig({ MCP_API_KEYS: keys } as NodeJS.ProcessEnv)).toThrow(/agentCode/);
  });

  it('create + resolve are both narrow: no default dashboard_save for Dylon', () => {
    expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools: [TICKET_RESOLVE_TOOL] })).toBe(false);
    expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools: [TICKET_CREATE_TOOL, TICKET_RESOLVE_TOOL] })).toBe(false);
    expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools: [TICKET_RESOLVE_TOOL, 'kronos_add_note'] })).toBe(true);

    const dylon = scopeFromDbEntry({
      keyId: 1,
      keyHash: 'h',
      clientId: 25,
      name: 'Dylon',
      agentCode: 'dylon',
      role: 'reader',
      allCompanies: false,
      companyIds: [8],
      allowedTools: ['kronos_get_ticket', TICKET_CREATE_TOOL, TICKET_RESOLVE_TOOL],
      canWrite: true,
      writeTools: [TICKET_CREATE_TOOL, TICKET_RESOLVE_TOOL],
    } as never);
    expect(dylon.allowedTools).toEqual(expect.arrayContaining([TICKET_CREATE_TOOL, TICKET_RESOLVE_TOOL]));
    expect(dylon.allowedTools).not.toContain('dashboard_save');
    expect(ticketResolveEnabled(dylon)).toBe(true);
  });

  it('a database client without agentCode loses it', () => {
    const noCode = scopeFromDbEntry({
      keyId: 2,
      keyHash: 'h',
      clientId: 30,
      name: 'X',
      role: 'reader',
      allCompanies: false,
      companyIds: [8],
      allowedTools: [TICKET_RESOLVE_TOOL],
      canWrite: true,
      writeTools: [TICKET_RESOLVE_TOOL],
    } as never);
    expect(noCode.allowedTools ?? []).not.toContain(TICKET_RESOLVE_TOOL);
  });
});

describe('kronos_resolve_ticket: pure rules', () => {
  it('critical fields mirror hasValidCriticalFields of the screen', () => {
    expect(criticalFieldsProblem(openCase())).toBeNull();
    expect(criticalFieldsProblem(openCase({ id_category: 10 }))).toMatch(/Categoría/);
    expect(criticalFieldsProblem(openCase({ id_subcategory: 288 }))).toMatch(/Subcategoría/);
    expect(criticalFieldsProblem(openCase({ id_activity: 230 }))).toMatch(/Actividad/);
    expect(criticalFieldsProblem(openCase({ priority: 'Sin Asignar' }))).toMatch(/Prioridad/);
    expect(criticalFieldsProblem(openCase({ id_category: null, id_subcategory: null, id_activity: null }))).toMatch(/Categoría, Subcategoría, Actividad/);
  });

  it('the resolution keeps the note and ends with who resolved it and the agent marker', () => {
    const text = buildResolutionText('  Se cambió el cable.\r\nQuedó OK.  ', 'Dylon', 'DYLON', 'Miguel Rojas');
    expect(text.startsWith('Se cambió el cable.\nQuedó OK.')).toBe(true);
    expect(text.endsWith('Resuelto por Miguel Rojas con el asistente Dylon. [agente:dylon]')).toBe(true);
  });
});

describe('kronos_resolve_ticket: transaction', () => {
  it('resolves like update_ticket (status 2, resolution, end_date) and rings the requester bell', async () => {
    const { tx, calls } = fakeTx();
    const r = await resolveTicketInTx(tx, scope(), person, agent, args());
    expect(r.status).toBe('resolved');
    expect(r.id_case).toBe(420);
    expect(r.technician_assigned_now).toBe(false);
    expect(r.notify_email).toBe('contacto@gsslatam.com');
    expect(r.resolved_by).toBe('Miguel Rojas');

    const upd = calls.find((c) => /^ UPDATE \[case\]/.test(c.text))!;
    expect(upd.text).toMatch(/id_status_case = \?/);
    expect(upd.text).toMatch(/end_date = COALESCE\(end_date, SYSDATETIME\(\)\)/);
    expect(upd.text).toMatch(/id_status_case NOT IN \(\?, \?\)/);
    expect(upd.values).toEqual(expect.arrayContaining([2, 149, 420]));
    expect(String(upd.values[1])).toMatch(/\[agente:dylon\]$/);

    const bell = calls.find((c) => /INSERT INTO notifications/.test(c.text))!;
    expect(bell.values).toEqual(['qa.chat@gsslatam.com', 'Ticket resuelto · Mesa de ayuda', '#420 — VPN no conecta (resuelto)', '/process/help-desk/view-ticket?id=420']);
  });

  it('falls back to the requester email when the case has no contact email, and skips the bell without one', async () => {
    const a = await resolveTicketInTx(fakeTx({ cases: [openCase({ email: null })] }).tx, scope(), person, agent, args());
    expect(a.notify_email).toBe('QA.Chat@gsslatam.com');
    const { tx, calls } = fakeTx({ cases: [openCase({ email: null, requester_email: null })] });
    const b = await resolveTicketInTx(tx, scope(), person, agent, args());
    expect(b.notify_email).toBeNull();
    expect(b.bell_notification).toBe(false);
    expect(calls.some((c) => /INSERT INTO notifications/.test(c.text))).toBe(false);
  });

  it('rejects a case that does not exist or is outside the key scope', async () => {
    const none = fakeTx({ cases: [] });
    await expect(resolveTicketInTx(none.tx, scope(), person, agent, args())).rejects.toThrow(/no existe/);
    const other = fakeTx({ cases: [openCase({ company: 9 })] });
    await expect(resolveTicketInTx(other.tx, scope(), person, agent, args())).rejects.toThrow(/alcance/);
    expect(wrote(other.calls)).toBe(false);
  });

  it('rejects a case already resolved or cancelled', async () => {
    await expect(resolveTicketInTx(fakeTx({ cases: [openCase({ id_status_case: 2 })] }).tx, scope(), person, agent, args())).rejects.toThrow(/ya está resuelto/);
    await expect(resolveTicketInTx(fakeTx({ cases: [openCase({ id_status_case: 3 })] }).tx, scope(), person, agent, args())).rejects.toThrow(/ya está cancelado/);
  });

  it('only a help-desk technician can resolve (checkHelpDeskOperatorAccess)', async () => {
    const { tx, calls } = fakeTx({ roster: [] });
    await expect(resolveTicketInTx(tx, scope(), person, agent, args())).rejects.toThrow(/no es técnico de la mesa de ayuda/);
    expect(wrote(calls)).toBe(false);
  });

  it('rejects inactive people and suppliers', async () => {
    await expect(resolveTicketInTx(fakeTx({ user: [{ email: 'x@y.com', isActive: false, role: 'user' }] }).tx, scope(), person, agent, args())).rejects.toThrow(/no está activa/);
    await expect(resolveTicketInTx(fakeTx({ user: [{ email: 'x@y.com', isActive: true, role: 'supplier' }] }).tx, scope(), person, agent, args())).rejects.toThrow(/no está activa/);
  });

  it('rejects an unclassified case before writing', async () => {
    const { tx, calls } = fakeTx({ cases: [openCase({ id_activity: 230 })] });
    await expect(resolveTicketInTx(tx, scope(), person, agent, args())).rejects.toThrow(/clasificarlo/);
    expect(wrote(calls)).toBe(false);
  });

  it('a case without technician needs assignToMe, then it is assigned to the resolver', async () => {
    const first = fakeTx({ cases: [openCase({ id_technical: null })] });
    await expect(resolveTicketInTx(first.tx, scope(), person, agent, args())).rejects.toThrow(/assignToMe/);
    expect(wrote(first.calls)).toBe(false);

    const { tx, calls } = fakeTx({ cases: [openCase({ id_technical: null })], roster: [{ id_subprocess_user_company: 777, id_company: 1 }] });
    const r = await resolveTicketInTx(tx, scope(), person, agent, args({ assignToMe: true }));
    expect(r.technician_assigned_now).toBe(true);
    expect(calls.find((c) => /^ UPDATE \[case\]/.test(c.text))!.values).toContain(777);
  });

  it('fails (rollback) when the case was closed between the read and the update', async () => {
    const { tx } = fakeTx({ updated: [] });
    await expect(resolveTicketInTx(tx, scope(), person, agent, args())).rejects.toThrow(/no se pudo actualizar/);
  });
});

describe('kronos_resolve_ticket: person of the turn and email', () => {
  const turn = vi.fn(async () => ({ agente: { code: 'dylon', display_name: 'Dylon' } as never, concesion: { idUser: 'u-tech', persona: 'Miguel Rojas' } as never }));

  it('resolves the person from the message, writes and notifies', async () => {
    const { tx } = fakeTx();
    const notify = vi.fn(async () => ({ sent: true, status: 201 }));
    const out = await resolveTicket(scope(), args(), { resolveTurn: turn, runInTx: async (fn) => fn(tx), notify });
    expect(turn).toHaveBeenCalledWith(expect.objectContaining({ agentCode: 'dylon' }), 11, 22);
    expect(out.result.status).toBe('resolved');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(out.email).toEqual({ sent: true, status: 201 });
  });

  it('notifyRequester=false skips the email', async () => {
    const { tx } = fakeTx();
    const notify = vi.fn();
    const out = await resolveTicket(scope(), args({ notifyRequester: false }), { resolveTurn: turn, runInTx: async (fn) => fn(tx), notify: notify as never });
    expect(notify).not.toHaveBeenCalled();
    expect(out.email.sent).toBe(false);
  });

  it('a turn that cannot be verified is a rejection and nothing is written', async () => {
    const runInTx = vi.fn();
    const bad = vi.fn(async () => {
      throw new ProyectosRechazo('No autorizado: no pude comprobar quién le escribe.');
    });
    await expect(resolveTicket(scope(), args(), { resolveTurn: bad, runInTx: runInTx as never })).rejects.toThrow(TicketResolveRejection);
    expect(runInTx).not.toHaveBeenCalled();
  });

  it('a key without the grant is rejected before the turn', async () => {
    const resolveTurn = vi.fn();
    await expect(resolveTicket(scope({ allowedTools: [TICKET_CREATE_TOOL] }), args(), { resolveTurn: resolveTurn as never })).rejects.toThrow(/no habilitada/);
    expect(resolveTurn).not.toHaveBeenCalled();
  });

  const resolved: TicketResolveResult = {
    status: 'resolved',
    id_case: 420,
    subject: 'VPN no conecta',
    company: { id_company: 1, company: 'GSS' },
    previous_status: 'Abierto',
    technician: 'Técnico Uno',
    technician_assigned_now: false,
    resolved_by: 'Miguel <Rojas>',
    end_date: '2026-12-21T15:00:00.000Z',
    notify_email: 'contacto@gsslatam.com',
    bell_notification: true,
    activity: 'Conexión',
    department: 'Tecnología',
    created_at: '2026-12-16T22:00:00.000Z',
    resolution: 'Se reinició el servicio.',
  };

  it('builds the same email as the screen, with the resolution row', () => {
    const mail = buildResolutionEmail(resolved);
    expect(mail.userEmail).toBe('contacto@gsslatam.com');
    expect(mail.title).toBe('Actualización del Caso #420 - VPN no conecta');
    expect(mail.table[0]).toMatchObject({ 'ID del Caso': 420, 'Asunto': 'VPN no conecta', 'Articulo': 'Conexión', 'Empresa': 'GSS', 'Fecha de Creación': '2026-12-16' });
    expect(mail.table[1]).toEqual({ 'Resolución': 'Se reinició el servicio.' });
    expect(mail.outro).toContain('Miguel &lt;Rojas&gt;');
  });

  it('sends through the app mail service, or explains why not', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 201 }));
    expect(await sendResolutionEmail(resolved, { base: 'http://mail.local', fetchImpl: fetchImpl as never })).toEqual({ sent: true, status: 201 });
    expect(fetchImpl).toHaveBeenCalledWith('http://mail.local/sapsend/sendMessage', expect.objectContaining({ method: 'POST' }));
    expect((await sendResolutionEmail(resolved, { base: null })).sent).toBe(false);
    expect((await sendResolutionEmail({ ...resolved, notify_email: null }, { base: 'http://mail.local' })).reason).toMatch(/correo/);
    const failing = vi.fn(async () => new Response('x', { status: 500 }));
    expect((await sendResolutionEmail(resolved, { base: 'http://mail.local', fetchImpl: failing as never })).sent).toBe(false);
  });
});
