import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Project schedule (2026-12-10): POST /api/proyectos requires the dates and
 * PATCH /api/proyectos/[id]/schedule lets the owner or a SynerLink admin change dates, status and progress.
 */
const h = vi.hoisted(() => {
  const db = {
    chatProject: { count: vi.fn(), findMany: vi.fn(), create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    chatProjectMember: { findMany: vi.fn() },
    chatProjectTask: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db, sessionUser: vi.fn(), resolveProject: vi.fn(), admin: vi.fn(), moduleCompanies: vi.fn(), designables: vi.fn() };
});

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => ({ prisma: h.db }));
vi.mock('../../access-control', () => ({ checkAdminPrivileges: h.admin }));
vi.mock('../../chat/http', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../chat/http')>();
  return { ...real, resolveSessionUser: h.sessionUser };
});
vi.mock('../../chat/projects', () => ({
  resolveProjectForUser: h.resolveProject,
  projectModuleCompanies: h.moduleCompanies,
  designableAgents: h.designables,
  listProjectsForUser: vi.fn(),
}));
vi.mock('../equipo', () => ({ pedirSugerencia: vi.fn() })); // english-check-ignore: mocks a legacy export
vi.mock('../estado-agente-servidor', () => ({ estadosTrabajandoVisibles: vi.fn(async () => []) })); // english-check-ignore: mocks a legacy export
vi.mock('../cronograma-rules', async (importOriginal) => {
  const real = await importOriginal<typeof import('../cronograma-rules')>();
  return { ...real, hoyBogota: () => '2026-12-10' }; // english-check-ignore: mocks a legacy export
});

import { NextRequest } from 'next/server';
import { POST as createProject } from '../../../app/api/proyectos/route';
import { PATCH as patchSchedule } from '../../../app/api/proyectos/[id]/schedule/route';
import { PATCH as patchProject } from '../../../app/api/proyectos/[id]/route';
import { scheduleDtoOf } from '../schedule';
import { isOpenProjectStatus } from '../schedule-rules';
import { MAX_OWNED_PROJECTS, OWNER_CAP_CREATE_ERROR, OWNER_CAP_REOPEN_ERROR, OWNER_CAP_RESTORE_ERROR } from '../../chat/projects-rules';
import { countOpenOwnedProjects } from '../owner-cap';

const { db } = h;
const params = (id = '7') => ({ params: Promise.resolve({ id }) });
const req = (url: string, method: string, body: unknown) =>
  new NextRequest(`http://x${url}`, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const project = (role: 'owner' | 'editor' | 'reader', archived = false) => ({ idProject: 7, name: 'Portafolio', idCompany: 3, profile: 'sin-conectores', role, archived });
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

const row = {
  created_at: new Date('2026-11-01T15:00:00Z'),
  start_date: d('2026-11-01'),
  planned_end_date: d('2026-12-31'),
  actual_end_date: null,
  status: 'in_progress',
  progress_override: null,
  dates_suggested: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.sessionUser.mockResolvedValue({ id: 'u-owner', email: 'owner@gsslatam.com' });
  h.resolveProject.mockResolvedValue(project('owner'));
  h.admin.mockResolvedValue(false);
  h.moduleCompanies.mockResolvedValue([{ idCompany: 3, companyName: 'GSS' }]);
  h.designables.mockResolvedValue(new Map([[3, []]]));
  db.chatProject.count.mockResolvedValue(0);
  db.chatProject.findMany.mockResolvedValue([]);
  db.chatProjectMember.findMany.mockResolvedValue([{ id_user: 'u-owner' }]);
  db.chatProject.create.mockResolvedValue({ id_project: 50 });
  db.chatProject.findUnique.mockResolvedValue(row);
  db.chatProject.update.mockResolvedValue({});
  db.chatProjectTask.findMany.mockResolvedValue([
    { id_project: 7, start_date: d('2026-11-01'), end_date: d('2026-11-10'), status: 'hecha', progress: null, is_milestone: false },
    { id_project: 7, start_date: d('2026-11-11'), end_date: d('2026-11-20'), status: 'en_curso', progress: 0, is_milestone: false },
  ]);
});

describe('POST /api/proyectos with the project dates', () => {
  it('without dates: 400 and nothing is created', async () => {
    const r = await createProject(req('/api/proyectos', 'POST', { name: 'X', idCompany: 3 }));
    expect(r.status).toBe(400);
    expect(db.chatProject.create).not.toHaveBeenCalled();
  });

  it('planned end before the start: 400', async () => {
    const r = await createProject(req('/api/proyectos', 'POST', { name: 'X', idCompany: 3, startDate: '2026-12-10', plannedEndDate: '2026-12-01' }));
    expect(r.status).toBe(400);
  });

  it('with dates: saves them confirmed, with the status by the start date', async () => {
    const r = await createProject(req('/api/proyectos', 'POST', { name: 'X', idCompany: 3, startDate: '2027-01-04', plannedEndDate: '2027-03-31' }));
    expect(r.status).toBe(201);
    const data = db.chatProject.create.mock.calls[0][0].data;
    expect(data.start_date).toEqual(d('2027-01-04'));
    expect(data.planned_end_date).toEqual(d('2027-03-31'));
    expect(data.status).toBe('planned');
    expect(data.dates_suggested).toBe(false);
    expect(data.actual_end_date).toBeNull();
  });
});

describe('PATCH /api/proyectos/[id]/schedule', () => {
  it('owner: saves, confirms the suggested dates and answers the recomputed schedule', async () => {
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { plannedEndDate: '2027-01-31', status: 'on_hold' }), params());
    expect(r.status).toBe(200);
    const update = db.chatProject.update.mock.calls[0][0];
    expect(update.where).toEqual({ id_project: 7 });
    expect(update.data).toMatchObject({ planned_end_date: d('2027-01-31'), status: 'on_hold', dates_suggested: false, schedule_updated_by: 'u-owner' });
    const body = await r.json();
    expect(body.schedule).toMatchObject({ startDate: '2026-11-01', plannedEndDate: '2027-01-31', status: 'on_hold', computedProgress: 50, progress: 50, datesSuggested: false });
  });

  it('editor without admin: 403 and nothing changes', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'finished' }), params());
    expect(r.status).toBe(403);
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });

  it('a SynerLink admin who is a member can edit', async () => {
    h.resolveProject.mockResolvedValue(project('reader'));
    h.admin.mockResolvedValue(true);
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'finished' }), params());
    expect(r.status).toBe(200);
    expect((await r.json()).schedule).toMatchObject({ status: 'finished', actualEndDate: '2026-12-10', progress: 100, health: 'closed' });
  });

  it('archived project: no changes', async () => {
    h.resolveProject.mockResolvedValue(project('owner', true));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'finished' }), params());
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });

  it('invalid values: 400', async () => {
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { progressOverride: 140 }), params());
    expect(r.status).toBe(400);
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/proyectos/[id]/schedule with the priority (2026-12-11)', () => {
  it('owner, priority only: saves it with the audit columns and keeps suggested dates suggested', async () => {
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { priority: 'critical' }), params());
    expect(r.status).toBe(200);
    const update = db.chatProject.update.mock.calls[0][0];
    expect(update.where).toEqual({ id_project: 7 });
    expect(update.data).toMatchObject({ priority: 'critical', schedule_updated_by: 'u-owner' });
    expect(update.data.schedule_updated_at).toBeInstanceOf(Date);
    expect(update.data).not.toHaveProperty('dates_suggested');
    expect(update.data).not.toHaveProperty('start_date');
    const body = await r.json();
    expect(body.schedule).toMatchObject({ priority: 'critical', datesSuggested: true, startDate: '2026-11-01' });
  });

  it('null clears the priority ("Sin prioridad")', async () => {
    db.chatProject.findUnique.mockResolvedValue({ ...row, priority: 'high' });
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { priority: null }), params());
    expect(r.status).toBe(200);
    expect(db.chatProject.update.mock.calls[0][0].data.priority).toBeNull();
    expect((await r.json()).schedule.priority).toBeNull();
  });

  it('priority with dates: one update with both, the dates confirmed', async () => {
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { plannedEndDate: '2027-01-31', priority: 'low' }), params());
    expect(r.status).toBe(200);
    expect(db.chatProject.update).toHaveBeenCalledTimes(1);
    expect(db.chatProject.update.mock.calls[0][0].data).toMatchObject({ priority: 'low', planned_end_date: d('2027-01-31'), dates_suggested: false });
    expect((await r.json()).schedule.priority).toBe('low');
  });

  it('dates only: the stored priority is not touched and comes back in the answer', async () => {
    db.chatProject.findUnique.mockResolvedValue({ ...row, priority: 'medium' });
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'on_hold' }), params());
    expect(r.status).toBe(200);
    expect(db.chatProject.update.mock.calls[0][0].data).not.toHaveProperty('priority');
    expect((await r.json()).schedule.priority).toBe('medium');
  });

  it('unknown value: 400 and nothing changes', async () => {
    for (const priority of ['urgent', 'CRITICAL', 3, true, {}]) {
      const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { priority }), params());
      expect(r.status).toBe(400);
    }
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });

  it('empty body: 400', async () => {
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', {}), params());
    expect(r.status).toBe(400);
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });

  it('editor or reader without admin: 403, same permission as the dates', async () => {
    for (const role of ['editor', 'reader'] as const) {
      h.resolveProject.mockResolvedValue(project(role));
      const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { priority: 'high' }), params());
      expect(r.status).toBe(403);
    }
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });

  it('a SynerLink admin who is a member can set it', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    h.admin.mockResolvedValue(true);
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { priority: 'high' }), params());
    expect(r.status).toBe(200);
    expect(db.chatProject.update.mock.calls[0][0].data).toMatchObject({ priority: 'high', schedule_updated_by: 'u-owner' });
  });

  it('archived project: no changes', async () => {
    h.resolveProject.mockResolvedValue(project('owner', true));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { priority: 'high' }), params());
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(db.chatProject.update).not.toHaveBeenCalled();
  });
});

describe('scheduleDtoOf (before the backfill)', () => {
  it('a project without dates gets the suggested ones, flagged as suggested', () => {
    const dto = scheduleDtoOf(
      { ...row, start_date: null, planned_end_date: null, dates_suggested: false },
      [{ startDate: '2026-11-01', endDate: '2027-02-01', status: 'pendiente', progress: null, isMilestone: false }],
      '2026-12-10'
    );
    expect(dto).toMatchObject({ startDate: '2026-11-01', plannedEndDate: '2027-02-01', datesSuggested: true, progress: 0, health: 'on_track' });
  });

  it('past its planned end and still open: delayed', () => {
    const dto = scheduleDtoOf({ ...row, planned_end_date: d('2026-12-01'), dates_suggested: false }, [], '2026-12-10');
    expect(dto.health).toBe('delayed');
  });
});

/*
 * Owner cap (2026-12-11, Nicolás Rivera, conv 1 msgs 51099–51103): only OPEN projects count
 * (not archived; status not finished/cancelled; NULL status counts as open).
 */
const owned = (open: number, extra: { status: string | null }[] = []) => [
  ...Array.from({ length: open }, () => ({ status: 'in_progress' })),
  ...extra,
];

describe('owner cap counts only open projects', () => {
  it('isOpenProjectStatus: finished/cancelled are closed; NULL and unknown are open', () => {
    expect(isOpenProjectStatus('finished')).toBe(false);
    expect(isOpenProjectStatus('cancelled')).toBe(false);
    for (const s of ['planned', 'in_progress', 'on_hold', null, undefined, 'legacy']) expect(isOpenProjectStatus(s)).toBe(true);
  });

  it('countOpenOwnedProjects: finished and cancelled are not counted, NULL is', async () => {
    db.chatProject.findMany.mockResolvedValue([{ status: 'in_progress' }, { status: 'finished' }, { status: 'cancelled' }, { status: null }, { status: 'on_hold' }]);
    expect(await countOpenOwnedProjects('u-owner')).toBe(3);
    expect(db.chatProject.findMany.mock.calls[0][0].where).toMatchObject({ archived: false, members: { some: { id_user: 'u-owner', role: 'owner' } } });
  });

  const body = { name: 'X', idCompany: 3, startDate: '2027-01-04', plannedEndDate: '2027-03-31' };

  it('create: 29 open + 18 finished + cancelled → created (closed ones do not count)', async () => {
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS - 1, [...Array(18).fill({ status: 'finished' }), { status: 'cancelled' }]));
    const r = await createProject(req('/api/proyectos', 'POST', body));
    expect(r.status).toBe(201);
  });

  it('create: NULL status counts as open → 29 open + 1 NULL is at the cap → 409', async () => {
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS - 1, [{ status: null }]));
    const r = await createProject(req('/api/proyectos', 'POST', body));
    expect(r.status).toBe(409);
    expect(db.chatProject.create).not.toHaveBeenCalled();
  });

  it('create at the cap: 409 with the new message', async () => {
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS));
    const r = await createProject(req('/api/proyectos', 'POST', body));
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe(OWNER_CAP_CREATE_ERROR);
    expect(OWNER_CAP_CREATE_ERROR).toBe('Ya es dueño de 30 proyectos abiertos (sin contar finalizados ni cancelados). Archive o finalice uno antes de crear otro.');
    expect(db.chatProject.create).not.toHaveBeenCalled();
  });

  it('reopen (finished → in_progress) with the owner at the cap: 409 and nothing changes', async () => {
    db.chatProject.findUnique.mockResolvedValue({ ...row, status: 'finished', actual_end_date: d('2026-12-01') });
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'in_progress' }), params());
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe(OWNER_CAP_REOPEN_ERROR);
    expect(db.chatProject.update).not.toHaveBeenCalled();
    // The project being reopened is excluded from its own count.
    expect(db.chatProject.findMany.mock.calls[0][0].where).toMatchObject({ NOT: { id_project: 7 } });
  });

  it('reopen (cancelled → planned) by an admin: the cap applies to the OWNER, not the admin', async () => {
    h.resolveProject.mockResolvedValue(project('reader'));
    h.admin.mockResolvedValue(true);
    db.chatProject.findUnique.mockResolvedValue({ ...row, status: 'cancelled' });
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'planned' }), params());
    expect(r.status).toBe(409);
    expect(db.chatProjectMember.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id_project: 7, role: 'owner' } }));
  });

  it('reopen below the cap: allowed', async () => {
    db.chatProject.findUnique.mockResolvedValue({ ...row, status: 'finished', actual_end_date: d('2026-12-01') });
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS - 1, [{ status: 'finished' }]));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'in_progress' }), params());
    expect(r.status).toBe(200);
    expect(db.chatProject.update).toHaveBeenCalled();
  });

  it('closing or editing an open project never checks the cap', async () => {
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS + 5));
    const r = await patchSchedule(req('/api/proyectos/7/schedule', 'PATCH', { status: 'finished' }), params());
    expect(r.status).toBe(200);
    expect(db.chatProjectMember.findMany).not.toHaveBeenCalled();
  });

  it('restore an archived OPEN project at the cap: 409; an archived FINISHED one restores', async () => {
    h.resolveProject.mockResolvedValue(project('owner', true));
    db.chatProject.findMany.mockResolvedValue(owned(MAX_OWNED_PROJECTS));
    db.chatProject.findUnique.mockResolvedValue({ status: 'in_progress' });
    const r = await patchProject(req('/api/proyectos/7', 'PATCH', { archived: false }), params());
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe(OWNER_CAP_RESTORE_ERROR);
    expect(db.chatProject.update).not.toHaveBeenCalled();

    db.chatProject.findUnique.mockResolvedValue({ status: 'finished' });
    const ok = await patchProject(req('/api/proyectos/7', 'PATCH', { archived: false }), params());
    expect(ok.status).toBe(200);
    expect(db.chatProject.update).toHaveBeenCalledWith({ where: { id_project: 7 }, data: { archived: false } });
  });
});
