/**
 * proyecto_actualizar / proyecto_miembros (2026-12-17): an agent administers a project on behalf of the
 * person of the turn, with preview and confirmation.
 *   - The rules are the front's (parity with lib/proyectos/schedule-rules.ts, priority-rules.ts and
 *     lib/chat/projects-rules.ts).
 *   - The person comes from the message; threads of the same project count; the agent must be designated.
 *   - Nothing is written without the person's confirmation message (exact text, recent, single use).
 *   - Read-only keys preview only; the default grant follows the central switch.
 * No real database: a fake transaction answers each query by its SQL text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as frontSchedule from '../../lib/proyectos/schedule-rules';
import * as frontPriority from '../../lib/proyectos/priority-rules';
import * as frontProjects from '../../lib/chat/projects-rules';
import type { AuthScope } from '../src/auth.js';
import {
  PROJECT_ADMIN_CODES,
  PROJECT_APPLY_PERMISSION,
  PROJECT_MEMBERS_TOOL,
  PROJECT_UPDATE_TOOL,
  scopeFromDbEntry,
  withDefaultProjectAdminTools,
} from '../src/auth.js';
import { KNOWN_TOOLS } from '../src/server.js';
import {
  accessRejection,
  adminTurnRejection,
  approvalCardBlock,
  confirmationCode,
  confirmationText,
  confirmMaxMinutes,
  isConfirmationOf,
  mergeProjectSchedule,
  normalizeDescription,
  normalizePriority,
  planMemberChange,
  planProjectUpdate,
  progressDirectOn,
  scheduleBaseOf,
  type Actor,
  type AdminTurnRow,
  type ProjectSnapshot,
  type ScheduleValues,
} from '../src/proyectos/admin.js';
import { projectAdminCanApply, projectAdminToolEnabled, registerProjectAdminTools, runMemberChange, runProjectUpdate, type RunDeps } from '../src/tools/projectAdmin.js';
import { ProyectosRechazo } from '../src/proyectos/nucleo.js';
import { callJson, connectClient } from './helpers.js';

const TODAY = '2026-12-17';

/* ───────────────────────────── Front parity ───────────────────────────── */

describe('front parity', () => {
  const base: ScheduleValues = { startDate: '2026-12-01', plannedEndDate: '2027-01-31', actualEndDate: null, status: 'in_progress', progressOverride: null };
  const cases: Record<string, unknown>[] = [
    { progressOverride: 60 },
    { progressOverride: null },
    { progressOverride: 101 },
    { progressOverride: 4.5 },
    { status: 'finished' },
    { status: 'cancelled', actualEndDate: '2026-12-10' },
    { status: 'on_hold' },
    { status: 'bogus' },
    { startDate: '2027-02-01' },
    { plannedEndDate: '2026-11-30' },
    { plannedEndDate: '2032-12-31' },
    { startDate: '2026-02-30' },
    { actualEndDate: '2026-12-20', status: 'finished' },
    { actualEndDate: '2026-11-20', status: 'finished' },
    { startDate: '2026-12-05', plannedEndDate: '2026-12-31', status: 'planned' },
    {},
  ];
  it('mergeProjectSchedule gives the same result as normalizeProjectSchedule', () => {
    for (const c of cases) {
      expect(mergeProjectSchedule(c, base, TODAY), JSON.stringify(c)).toEqual(frontSchedule.normalizeProjectSchedule(c, base, TODAY));
    }
  });
  it('priority and description validation are the same as the front', () => {
    for (const v of ['critical', 'high', 'medium', 'low', 'none', null, '', 'urgent', 3]) {
      expect(normalizePriority(v)).toEqual(frontPriority.normalizeProjectPriority(v));
    }
    for (const v of [undefined, null, '', '  hola  ', 'a\r\nb', 'x'.repeat(1001), 42]) {
      expect(normalizeDescription(v)).toEqual(frontProjects.normalizeProjectDescription(v));
    }
  });
  it('the limits are the front ones', () => {
    expect(frontProjects.MAX_PROJECT_MEMBERS).toBe(20);
    expect(frontProjects.MAX_OWNED_PROJECTS).toBe(30);
    expect(frontProjects.MAX_PROJECT_DESCRIPTION_CHARS).toBe(1000);
    expect(frontSchedule.MAX_PROJECT_SPAN_DAYS).toBe(5 * 366);
  });
  it('suggested dates follow scheduleValuesOf', () => {
    const r = scheduleBaseOf(
      { created_at: '2026-12-01T10:00:00Z', start_date: null, planned_end_date: null, actual_end_date: null, status: null, progress_override: null, dates_suggested: 0 },
      [],
      TODAY
    );
    expect(r).toEqual({ values: { startDate: '2026-12-01', plannedEndDate: '2026-12-31', actualEndDate: null, status: 'in_progress', progressOverride: null }, suggested: true });
  });
});

/* ───────────────────────────── The turn ───────────────────────────── */

const turnRow = (p: Partial<AdminTurnRow> = {}): AdminTurnRow => ({
  id_conversation: 900,
  kind: 'direct',
  conv_agent: 7,
  conv_user: 'u-owner',
  conv_archived: 0,
  role: 'user',
  id_user_author: 'u-owner',
  reciente: 1,
  entregado_al_agente: 0, // english-check-ignore: legacy SQL alias of the turn row
  name: 'Ana Dueña',
  email: 'ana@gsslatam.com',
  isActive: true,
  user_role: 'user',
  id_project: null,
  body: 'Ponga el avance en 60',
  age_seconds: 10,
  ...p,
});

describe('who asks (main chat or a thread of the same project)', () => {
  it('main chat: the same rule as the reads', () => {
    expect(adminTurnRejection(turnRow(), 7, 48)).toBeNull();
    expect(adminTurnRejection(turnRow({ conv_agent: 8 }), 7, 48)).toMatch(/otro agente/);
    expect(adminTurnRejection(turnRow({ role: 'agent' }), 7, 48)).toMatch(/persona/);
    expect(adminTurnRejection(turnRow({ reciente: 0 }), 7, 48)).toMatch(/antiguo/);
    expect(adminTurnRejection(turnRow({ kind: 'group', entregado_al_agente: 0 }), 7, 48)).toMatch(/grupo/); // english-check-ignore: legacy SQL alias of the turn row
    expect(adminTurnRejection(undefined, 7, 48)).toMatch(/no existe/);
  });
  it('thread: only of the same project, of this agent or delivered to it', () => {
    expect(adminTurnRejection(turnRow({ kind: 'project', id_project: 48, conv_user: 'u-other' }), 7, 48)).toBeNull();
    expect(adminTurnRejection(turnRow({ kind: 'project', id_project: 49 }), 7, 48)).toMatch(/otro proyecto/);
    expect(adminTurnRejection(turnRow({ kind: 'project', id_project: 48, conv_agent: 8 }), 7, 48)).toMatch(/no es de este agente/);
    expect(adminTurnRejection(turnRow({ kind: 'project', id_project: 48, conv_agent: 8, entregado_al_agente: 1 }), 7, 48)).toBeNull(); // english-check-ignore: legacy SQL alias of the turn row
    expect(adminTurnRejection(turnRow({ kind: 'project', id_project: 48, isActive: 0 }), 7, 48)).toMatch(/inactiva/);
  });
});

/* ───────────────────────────── Plans ───────────────────────────── */

const snapshot = (p: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({
  idProject: 48,
  name: 'Comex',
  description: 'Importaciones',
  archived: false,
  schedule: { startDate: '2026-12-01', plannedEndDate: '2027-01-31', actualEndDate: null, status: 'in_progress', progressOverride: null },
  datesSuggested: false,
  priority: null,
  tasks: [{ startDate: '2026-12-01', endDate: '2026-12-10', status: 'en_curso', progress: 40, isMilestone: false }],
  members: [
    { id_user: 'u-owner', role: 'owner', name: 'Ana Dueña', email: 'ana@gsslatam.com' },
    { id_user: 'u-reader', role: 'reader', name: 'Luis Lector', email: 'luis@gsslatam.com' },
    { id_user: 'u-editor', role: 'editor', name: 'Eva Editora', email: 'eva@gsslatam.com' },
  ],
  ...p,
});

const actor = (p: Partial<Actor> = {}): Actor => ({
  idUser: 'u-owner',
  person: 'Ana Dueña',
  role: 'owner',
  isAdmin: false,
  hasModule: true,
  agentDesignated: true,
  isAgentOwner: false,
  ...p,
});

describe('access gate', () => {
  it('needs the agent designated (or its owner), membership, the module and an active project', () => {
    expect(accessRejection(snapshot(), actor())).toBeNull();
    expect(accessRejection(snapshot(), actor({ agentDesignated: false }))).toMatch(/no está designado/);
    expect(accessRejection(snapshot(), actor({ agentDesignated: false, isAgentOwner: true }))).toBeNull();
    expect(accessRejection(snapshot(), actor({ role: null, isAdmin: true }))).toMatch(/no es miembro/);
    expect(accessRejection(snapshot(), actor({ hasModule: false }))).toMatch(/permiso Proyectos/);
    expect(accessRejection(snapshot({ archived: true }), actor())).toMatch(/archivado/);
    expect(accessRejection(null, null)).toMatch(/no encontrado/);
  });
});

describe('planProjectUpdate (what the person can do in the project screen)', () => {
  it('owner: before → after, recomputed progress and health', () => {
    const r = planProjectUpdate(snapshot(), { progress: 60, priority: 'high' }, actor(), TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.diff.map((d) => d.field)).toEqual(['progress', 'priority']);
    expect(r.value.diff[0]).toMatchObject({ before: '40 % (calculado por las tareas)', after: '60 % (manual)' });
    expect(r.value.progress).toEqual({ before: 40, after: 60 });
    expect(r.value.progressOnly).toBe(false);
    expect(r.value.raw).toEqual({ progress: [null, 60], priority: [null, 'high'] });
  });
  it('reader and editor cannot change the schedule; an administrator member can, but not the description', () => {
    const reader = planProjectUpdate(snapshot(), { progress: 60 }, actor({ role: 'reader', idUser: 'u-reader', person: 'Luis Lector' }), TODAY);
    expect(reader).toMatchObject({ ok: false, denied: true });
    expect(!reader.ok && reader.error).toMatch(/Luis Lector es lector/);
    expect(planProjectUpdate(snapshot(), { status: 'on_hold' }, actor({ role: 'editor' }), TODAY)).toMatchObject({ ok: false, denied: true });
    expect(planProjectUpdate(snapshot(), { status: 'on_hold' }, actor({ role: 'editor', isAdmin: true }), TODAY).ok).toBe(true);
    expect(planProjectUpdate(snapshot(), { description: 'Nueva' }, actor({ role: 'editor', isAdmin: true }), TODAY)).toMatchObject({ ok: false, denied: true });
    expect(planProjectUpdate(snapshot(), { description: 'Nueva' }, actor(), TODAY).ok).toBe(true);
  });
  it('validation errors are the front ones and are not permission denials', () => {
    const r = planProjectUpdate(snapshot(), { planned_end_date: '2026-11-01' }, actor(), TODAY);
    expect(r).toEqual({ ok: false, error: 'La fecha de fin planeada no puede ser anterior a la de inicio.' });
    expect(planProjectUpdate(snapshot(), {}, actor(), TODAY)).toMatchObject({ ok: false });
    expect(planProjectUpdate(snapshot({ priority: 'high' }), { priority: 'high' }, actor(), TODAY)).toMatchObject({ ok: false, error: expect.stringMatching(/ya tiene esos valores/) });
  });
  it('flags progress-only changes and reopening', () => {
    const p = planProjectUpdate(snapshot(), { progress: 70 }, actor(), TODAY);
    expect(p.ok && p.value.progressOnly).toBe(true);
    const closed = snapshot({ schedule: { startDate: '2026-12-01', plannedEndDate: '2027-01-31', actualEndDate: '2026-12-15', status: 'finished', progressOverride: null } });
    const reopen = planProjectUpdate(closed, { status: 'in_progress' }, actor(), TODAY);
    expect(reopen.ok && reopen.value.reopening).toBe(true);
    expect(reopen.ok && reopen.value.diff.map((d) => d.field)).toEqual(['actual_end_date', 'status']);
  });
});

describe('planMemberChange (rules of the members screen)', () => {
  const target = (p = {}) => ({ id: 'u-new', name: 'Nora Nueva', email: 'nora@gsslatam.com', isActive: true, isSupplier: false, hasModule: true, ...p });
  it('add: owner only, eligible person, not a member yet, editor by default', () => {
    const r = planMemberChange(snapshot(), actor(), 'add', target(), undefined);
    expect(r.ok && r.value.op).toEqual({ kind: 'insert', idUser: 'u-new', role: 'editor' });
    expect(planMemberChange(snapshot(), actor({ role: 'editor' }), 'add', target(), 'reader')).toMatchObject({ ok: false, denied: true });
    expect(planMemberChange(snapshot(), actor(), 'add', target({ hasModule: false }), 'reader')).toMatchObject({ ok: false, error: expect.stringMatching(/permiso Proyectos/) });
    expect(planMemberChange(snapshot(), actor(), 'add', target({ id: 'u-reader' }), 'reader')).toMatchObject({ ok: false, error: expect.stringMatching(/ya es miembro/) });
    expect(planMemberChange(snapshot(), actor(), 'add', target(), 'owner')).toMatchObject({ ok: false, error: expect.stringMatching(/dueño no se asigna/) });
    expect(planMemberChange(snapshot(), actor(), 'add', null, 'reader')).toMatchObject({ ok: false, error: expect.stringMatching(/No encontré/) });
    const full = snapshot({ members: Array.from({ length: 20 }, (_, i) => ({ id_user: `u${i}`, role: i ? 'editor' : 'owner', name: null, email: null })) });
    expect(planMemberChange(full, actor({ idUser: 'u0' }), 'add', target(), 'reader')).toMatchObject({ ok: false, error: expect.stringMatching(/máximo 20/) });
  });
  it('change_role: owner only, never the owner role', () => {
    const r = planMemberChange(snapshot(), actor(), 'change_role', target({ id: 'u-reader' }), 'editor');
    expect(r.ok && r.value.op).toEqual({ kind: 'update', idUser: 'u-reader', role: 'editor' });
    expect(planMemberChange(snapshot(), actor(), 'change_role', target({ id: 'u-owner' }), 'reader')).toMatchObject({ ok: false, error: 'El rol del dueño no se cambia.' });
    expect(planMemberChange(snapshot(), actor(), 'change_role', target({ id: 'u-reader' }), 'reader')).toMatchObject({ ok: false });
    expect(planMemberChange(snapshot(), actor({ role: 'reader', idUser: 'u-reader' }), 'change_role', target({ id: 'u-editor' }), 'reader')).toMatchObject({ ok: false, denied: true });
  });
  it('remove: same decisions as canRemoveMember', () => {
    const roles = ['owner', 'editor', 'reader'] as const;
    const ids: Record<string, string> = { owner: 'u-owner', editor: 'u-editor', reader: 'u-reader' };
    for (const actorRole of roles) {
      for (const targetRole of roles) {
        for (const self of [true, false]) {
          if (self && actorRole !== targetRole) continue;
          const actorId = self ? ids[targetRole]! : actorRole === targetRole ? 'u-someone' : ids[actorRole]!;
          const s = snapshot({ members: [...snapshot().members, { id_user: 'u-someone', role: actorRole, name: 'X', email: 'x@g.com' }] });
          const mine = planMemberChange(s, actor({ role: actorRole, idUser: actorId }), 'remove', target({ id: ids[targetRole] }), undefined);
          const front = frontProjects.canRemoveMember({ actorId, actorRole, targetId: ids[targetRole]!, targetRole });
          expect(mine.ok, `${actorRole} → ${targetRole} self=${self}`).toBe(front.ok);
        }
      }
    }
  });
});

describe('confirmation text and code', () => {
  const parts = { idProject: 48, tool: 'proyecto_actualizar', request: { changes: { progress: 60 } }, idUser: 'u-owner', agentCode: 'orus', state: { a: 1 } };
  it('changes with the state, the request, the person and the agent', () => {
    const c = confirmationCode(parts);
    expect(c).toMatch(/^[0-9A-F]{8}$/);
    expect(confirmationCode({ ...parts, state: { a: 2 } })).not.toBe(c);
    expect(confirmationCode({ ...parts, request: { changes: { progress: 61 } } })).not.toBe(c);
    expect(confirmationCode({ ...parts, idUser: 'u-other' })).not.toBe(c);
    expect(confirmationCode({ ...parts, agentCode: 'kepler' })).not.toBe(c);
    expect(confirmationCode({ ...parts, request: { changes: { progress: 60 } }, state: { a: 1 } })).toBe(c);
  });
  it('accepts the exact text with harmless differences only', () => {
    const t = confirmationText(48, 'AB12CD34');
    expect(t).toBe('CONFIRMAR CAMBIO PROYECTO #48 AB12CD34');
    expect(isConfirmationOf('  confirmar cambio proyecto #48   ab12cd34. ', t)).toBe(true);
    expect(isConfirmationOf('**CONFIRMAR CAMBIO PROYECTO #48 AB12CD34**', t)).toBe(true);
    expect(isConfirmationOf('CONFIRMAR CAMBIO PROYECTO #48 AB12CD35', t)).toBe(false);
    expect(isConfirmationOf('sí, confirmar cambio proyecto #48 AB12CD34', t)).toBe(false);
  });
  it('the ApprovalCard replies exactly the confirmation text', () => {
    const block = approvalCardBlock('Cambiar «Comex»', 'Avance: 40 % → 60 %', 'CONFIRMAR CAMBIO PROYECTO #48 AB12CD34');
    expect(block).toContain('reply: "CONFIRMAR CAMBIO PROYECTO #48 AB12CD34"');
    expect(block.startsWith('```openui\nroot = card\ncard = ApprovalCard(')).toBe(true);
  });
  it('flags: progress direct off and 30 minutes by default', () => {
    expect(progressDirectOn({} as NodeJS.ProcessEnv)).toBe(false);
    expect(progressDirectOn({ MCP_PROJECT_ADMIN_PROGRESS_DIRECT: 'on' } as NodeJS.ProcessEnv)).toBe(true);
    expect(confirmMaxMinutes({} as NodeJS.ProcessEnv)).toBe(30);
    expect(confirmMaxMinutes({ MCP_PROJECT_ADMIN_CONFIRM_MINUTES: '500' } as NodeJS.ProcessEnv)).toBe(30);
    expect(confirmMaxMinutes({ MCP_PROJECT_ADMIN_CONFIRM_MINUTES: '15' } as NodeJS.ProcessEnv)).toBe(15);
  });
});

/* ───────────────────────────── Keys ───────────────────────────── */

describe('keys: default grant, central switch, preview-only for read-only clients', () => {
  const dbEntry = (p = {}) => ({ keyId: 1, keyHash: 'h', clientId: 1, name: 'zoe', agentCode: 'zoe', allCompanies: false, companyIds: [1], allowedTools: [] as string[], ...p });
  const on = { MCP_PROJECT_ADMIN_TOOLS_DEFAULT: 'on' } as NodeJS.ProcessEnv;
  const off = { MCP_PROJECT_ADMIN_TOOLS_DEFAULT: 'off' } as NodeJS.ProcessEnv;
  afterEach(() => {
    process.env.MCP_PROJECT_ADMIN_TOOLS_DEFAULT = 'off';
  });
  it('the codes are known tools (a file key may list them)', () => {
    for (const c of PROJECT_ADMIN_CODES) expect(KNOWN_TOOLS.has(c)).toBe(true);
  });
  it('agent keys get the tools; the apply permission only when they may write; nothing without agentCode or with the switch off', () => {
    expect(withDefaultProjectAdminTools([], 'zoe', { canWrite: true }, on)).toEqual([PROJECT_UPDATE_TOOL, PROJECT_MEMBERS_TOOL, PROJECT_APPLY_PERMISSION]);
    expect(withDefaultProjectAdminTools([], 'zoe', { canWrite: false }, on)).toEqual([PROJECT_UPDATE_TOOL, PROJECT_MEMBERS_TOOL]);
    expect(withDefaultProjectAdminTools([], null, { canWrite: true }, on)).toEqual([]);
    expect(withDefaultProjectAdminTools(['kronos_search'], 'zoe', { canWrite: true }, off)).toEqual(['kronos_search']);
  });
  it('database clients: read-only → preview only; write mode → apply; narrow writer → preview only', () => {
    process.env.MCP_PROJECT_ADMIN_TOOLS_DEFAULT = 'on';
    const ro = scopeFromDbEntry(dbEntry());
    expect(projectAdminToolEnabled(ro, PROJECT_UPDATE_TOOL, on)).toBe(true);
    expect(projectAdminCanApply(ro, on)).toBe(false);
    const rw = scopeFromDbEntry(dbEntry({ canWrite: true }));
    expect(projectAdminCanApply(rw, on)).toBe(true);
    const narrow = scopeFromDbEntry(dbEntry({ canWrite: true, allowedTools: ['kronos_create_ticket'], writeTools: ['kronos_create_ticket'] }));
    expect(projectAdminCanApply(narrow, on)).toBe(false);
    const noCode = scopeFromDbEntry(dbEntry({ agentCode: null, canWrite: true }));
    expect(projectAdminToolEnabled(noCode, PROJECT_UPDATE_TOOL, on)).toBe(false);
  });
  it('unrestricted file keys follow the switch', () => {
    const legacy: AuthScope = { agent: 'horus', role: 'admin', allCompanies: true, companyIds: [] };
    expect(projectAdminToolEnabled(legacy, PROJECT_MEMBERS_TOOL, on)).toBe(true);
    expect(projectAdminCanApply(legacy, on)).toBe(true);
    expect(projectAdminToolEnabled(legacy, PROJECT_MEMBERS_TOOL, off)).toBe(false);
  });
});

/* ───────────────────────────── The whole flow on a fake transaction ───────────────────────────── */

interface World {
  turn: AdminTurnRow;
  project: Record<string, unknown> | null;
  members: { id_user: string; role: string; name: string | null; email: string | null }[];
  used: boolean;
  target: Record<string, unknown> | null;
  ownerAtCap: boolean;
  writes: string[];
  events: { action: string; detail: string; changes: string | null }[];
}

function world(p: Partial<World> = {}): World {
  return {
    turn: turnRow({ id_conversation: 900 }),
    project: {
      id_project: 48,
      name: 'Comex',
      description: 'Importaciones',
      archived: 0,
      created_at: new Date('2026-12-01T00:00:00Z'),
      start_date: new Date('2026-12-01T00:00:00Z'),
      planned_end_date: new Date('2027-01-31T00:00:00Z'),
      actual_end_date: null,
      status: 'in_progress',
      progress_override: null,
      dates_suggested: 0,
      priority: null,
      member_role: 'owner',
      agent_designated: 1,
      has_module: 1,
      has_admin_subprocess: 0,
    },
    members: snapshot().members,
    used: false,
    target: null,
    ownerAtCap: false,
    writes: [],
    events: [],
    ...p,
  };
}

function depsFor(w: World): RunDeps {
  const sqlOf = (q: unknown) => String((q as { sql?: string }).sql ?? q).replace(/\s+/g, ' ');
  const db = {
    async $queryRaw(q: unknown) {
      const t = sqlOf(q);
      if (t.includes('FROM agent a')) return [{ id_agent: 7, code: 'orus', display_name: 'Orus', id_subprocess: 70 }];
      if (t.includes('FROM chat_message m')) return [w.turn];
      if (t.includes('AS member_role')) return w.project ? [w.project] : [];
      if (t.includes('FROM chat_project_task t')) return [{ start_date: new Date('2026-12-01T00:00:00Z'), end_date: new Date('2026-12-10T00:00:00Z'), status: 'en_curso', progress: 40, is_milestone: 0 }];
      if (t.includes('FROM chat_project_member m LEFT JOIN [user]')) return w.members;
      if (t.includes('FROM chat_project_event')) return w.used ? [{ ok: 1 }] : [];
      if (t.includes('FROM [user] u WHERE LOWER')) return w.target ? [w.target] : [];
      if (t.includes('SELECT TOP 1 m.id_user FROM chat_project_member m')) return w.ownerAtCap ? [{ id_user: 'u-owner' }] : [];
      return [];
    },
    async $executeRaw(q: unknown) {
      const t = sqlOf(q);
      const values = (q as { values?: unknown[] }).values ?? [];
      if (t.startsWith('INSERT INTO chat_project_event') || t.includes('INSERT INTO chat_project_event')) {
        w.events.push({ action: String(values[3]), detail: String(values[4]), changes: (values[5] as string | null) ?? null });
      } else {
        w.writes.push(t.trim());
      }
      return 1;
    },
  };
  return {
    transaction: async (fn) => {
      const snapshotWrites = w.writes.length;
      const snapshotEvents = w.events.length;
      try {
        return await fn(db as never);
      } catch (e) {
        // Rollback.
        w.writes.splice(snapshotWrites);
        w.events.splice(snapshotEvents);
        throw e;
      }
    },
    today: () => TODAY,
    env: { MCP_PROJECT_ADMIN_TOOLS_DEFAULT: 'on' } as NodeJS.ProcessEnv,
    isAgentOwner: async () => false,
  };
}

const ORUS_RW: AuthScope = { agent: 'orus', role: 'reader', allCompanies: false, companyIds: [1], agentCode: 'orus', allowedTools: [...PROJECT_ADMIN_CODES] };
const ORUS_RO: AuthScope = { ...ORUS_RW, allowedTools: [PROJECT_UPDATE_TOOL, PROJECT_MEMBERS_TOOL] };
const updateArgs = (p = {}) => ({ conversation_id: 900, message_id: 5001, project_id: 48, changes: { progress: 60 }, ...p });

describe('runProjectUpdate: preview, confirmation, apply and audit', () => {
  it('preview writes nothing and returns before → after, the confirmation text and the ApprovalCard', async () => {
    const w = world();
    const r = await runProjectUpdate(ORUS_RW, updateArgs(), depsFor(w));
    expect(r.mode).toBe('preview');
    if (r.mode !== 'preview') return;
    expect(r.changes[0]).toMatchObject({ field: 'progress', after: '60 % (manual)' });
    expect(r.confirmation_text).toMatch(/^CONFIRMAR CAMBIO PROYECTO #48 [0-9A-F]{8}$/);
    expect(r.approval_card).toContain(r.confirmation_text);
    expect(r.can_apply).toBe(true);
    expect(w.writes).toEqual([]);
    expect(w.events).toEqual([]);
  });

  it('the confirmation message applies it once, with the audit row', async () => {
    const w = world();
    const preview = await runProjectUpdate(ORUS_RW, updateArgs(), depsFor(w));
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    w.turn = turnRow({ body: preview.confirmation_text, age_seconds: 60 });
    const applied = await runProjectUpdate(ORUS_RW, updateArgs({ message_id: 5002, confirm: true }), depsFor(w));
    expect(applied.mode).toBe('applied');
    expect(w.writes).toHaveLength(1);
    expect(w.writes[0]).toMatch(/^UPDATE chat_project SET .*progress_override = .*schedule_updated_by = .*updated_at = SYSUTCDATETIME\(\) WHERE id_project = .* AND archived = 0$/);
    expect(w.events).toHaveLength(1);
    expect(w.events[0]!.action).toBe('admin_aplicar');
    expect(w.events[0]!.detail).toMatch(/Agente orus aplicó proyecto_actualizar a nombre de Ana Dueña, que lo confirmó en SynerLink \(mensaje #5002\)/);
    expect(JSON.parse(w.events[0]!.changes!)).toMatchObject({ progress: [null, 60], confirmationMessageId: 5002, tool: 'proyecto_actualizar' });
  });

  it('rejects a confirmation that does not match, is old, was used, or comes with other parameters', async () => {
    const w = world();
    const preview = await runProjectUpdate(ORUS_RW, updateArgs(), depsFor(w));
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    w.turn = turnRow({ body: 'sí, hágale' });
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ confirm: true }), depsFor(w))).rejects.toThrow(/no es la confirmación/);
    w.turn = turnRow({ body: preview.confirmation_text });
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ confirm: true, changes: { progress: 90 } }), depsFor(w))).rejects.toThrow(/no es la confirmación/);
    w.turn = turnRow({ body: preview.confirmation_text, age_seconds: 31 * 60 });
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ confirm: true }), depsFor(w))).rejects.toThrow(/más de 30 minutos/);
    w.turn = turnRow({ body: preview.confirmation_text });
    w.used = true;
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ confirm: true }), depsFor(w))).rejects.toThrow(/ya se usó/);
    // Another person clicking the same button gets another code.
    w.used = false;
    w.turn = turnRow({ body: preview.confirmation_text, id_user_author: 'u-editor', conv_user: 'u-editor' });
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ confirm: true }), depsFor(w))).rejects.toThrow(/no es la confirmación/);
    expect(w.writes).toEqual([]);
  });

  it('a state change after the preview invalidates the confirmation', async () => {
    const w = world();
    const preview = await runProjectUpdate(ORUS_RW, updateArgs(), depsFor(w));
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    w.project = { ...w.project!, priority: 'high' };
    w.turn = turnRow({ body: preview.confirmation_text });
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ confirm: true }), depsFor(w))).rejects.toThrow(/no es la confirmación/);
  });

  it('a read-only key previews but never applies', async () => {
    const w = world();
    const r = await runProjectUpdate(ORUS_RO, updateArgs(), depsFor(w));
    expect(r.mode === 'preview' && r.can_apply).toBe(false);
    await expect(runProjectUpdate(ORUS_RO, updateArgs({ confirm: true }), depsFor(w))).rejects.toThrow(/solo puede mostrar la vista previa/);
  });

  it('a reader is denied and the denial is audited (outside the rolled-back transaction)', async () => {
    const w = world({ project: { ...world().project!, member_role: 'reader' } });
    w.turn = turnRow({ id_user_author: 'u-reader', conv_user: 'u-reader', name: 'Luis Lector' });
    await expect(runProjectUpdate(ORUS_RW, updateArgs(), depsFor(w))).rejects.toBeInstanceOf(ProyectosRechazo);
    expect(w.writes).toEqual([]);
    expect(w.events).toHaveLength(1);
    expect(w.events[0]).toMatchObject({ action: 'admin_denegar' });
    expect(w.events[0]!.detail).toMatch(/Luis Lector es lector/);
  });

  it('an agent not designated in the project is rejected', async () => {
    const w = world({ project: { ...world().project!, agent_designated: 0 } });
    await expect(runProjectUpdate(ORUS_RW, updateArgs(), depsFor(w))).rejects.toThrow(/no está designado/);
  });

  it('reopening respects the owner cap', async () => {
    const w = world({
      ownerAtCap: true,
      project: { ...world().project!, status: 'finished', actual_end_date: new Date('2026-12-15T00:00:00Z') },
    });
    const preview = await runProjectUpdate(ORUS_RW, updateArgs({ changes: { status: 'in_progress' } }), depsFor(w));
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    w.turn = turnRow({ body: preview.confirmation_text });
    await expect(runProjectUpdate(ORUS_RW, updateArgs({ changes: { status: 'in_progress' }, confirm: true }), depsFor(w))).rejects.toThrow(/proyectos abiertos/);
  });

  it('progress-only changes apply at once only with MCP_PROJECT_ADMIN_PROGRESS_DIRECT=on', async () => {
    const w = world();
    const deps = { ...depsFor(w), env: { MCP_PROJECT_ADMIN_TOOLS_DEFAULT: 'on', MCP_PROJECT_ADMIN_PROGRESS_DIRECT: 'on' } as NodeJS.ProcessEnv };
    const r = await runProjectUpdate(ORUS_RW, updateArgs(), deps);
    expect(r).toMatchObject({ mode: 'applied', direct: true });
    expect(w.events[0]!.detail).toMatch(/directo, sin confirmación/);
    const w2 = world();
    const mixed = await runProjectUpdate(ORUS_RW, updateArgs({ changes: { progress: 60, priority: 'high' } }), { ...depsFor(w2), env: deps.env });
    expect(mixed.mode).toBe('preview');
  });
});

describe('runMemberChange', () => {
  it('adds a member after confirmation; the owner role is never touched', async () => {
    const w = world({ target: { id: 'u-new', name: 'Nora Nueva', email: 'nora@gsslatam.com', isActive: true, role: 'user', has_module: 1 } });
    const args = { conversation_id: 900, message_id: 5001, project_id: 48, action: 'add' as const, member_email: 'Nora@GSSLatam.com', role: 'reader' as const };
    const preview = await runMemberChange(ORUS_RW, args, depsFor(w));
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    expect(preview.changes[0]).toMatchObject({ before: 'no es miembro', after: 'lector' });
    w.turn = turnRow({ body: preview.confirmation_text });
    const applied = await runMemberChange(ORUS_RW, { ...args, member_email: 'nora@gsslatam.com', confirm: true }, depsFor(w));
    expect(applied.mode).toBe('applied');
    expect(w.writes[0]).toMatch(/^INSERT INTO chat_project_member/);
    expect(w.events[0]!.detail).toMatch(/proyecto_miembros/);
  });
  it('a reader may remove only themself', async () => {
    const w = world({ project: { ...world().project!, member_role: 'reader' }, target: { id: 'u-editor', name: 'Eva Editora', email: 'eva@gsslatam.com', isActive: true, role: 'user', has_module: 1 } });
    w.turn = turnRow({ id_user_author: 'u-reader', conv_user: 'u-reader', name: 'Luis Lector' });
    await expect(runMemberChange(ORUS_RW, { conversation_id: 900, message_id: 5001, project_id: 48, action: 'remove', member_email: 'eva@gsslatam.com' }, depsFor(w))).rejects.toThrow(/retirar a otras personas/);
    w.target = { id: 'u-reader', name: 'Luis Lector', email: 'luis@gsslatam.com', isActive: true, role: 'user', has_module: 1 };
    const self = await runMemberChange(ORUS_RW, { conversation_id: 900, message_id: 5001, project_id: 48, action: 'remove', member_email: 'luis@gsslatam.com' }, depsFor(w));
    expect(self.mode).toBe('preview');
  });
});

describe('MCP registration', () => {
  it('registers both tools for a listed key and answers through the protocol', async () => {
    const w = world();
    const server = new McpServer({ name: 't', version: '1' });
    registerProjectAdminTools(server, { scope: ORUS_RW, audit: { log: async () => undefined } as never, deps: depsFor(w) });
    const client = await connectClient(server);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([PROJECT_UPDATE_TOOL, PROJECT_MEMBERS_TOOL]);
    const r = await callJson(client, PROJECT_UPDATE_TOOL, updateArgs());
    expect(r.isError).toBeFalsy();
    expect((r.data as { mode: string }).mode).toBe('preview');
    const bad = await callJson(client, PROJECT_UPDATE_TOOL, updateArgs({ changes: { health: 'on_track' } }));
    expect(bad.isError).toBe(true);
  });
  it('a key that does not list them gets nothing', async () => {
    const server = new McpServer({ name: 't', version: '1' });
    server.tool('kronos_search', 'other tool', async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
    registerProjectAdminTools(server, { scope: { ...ORUS_RW, allowedTools: ['kronos_search'] }, audit: { log: async () => undefined } as never });
    const client = await connectClient(server);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['kronos_search']);
  });
});
