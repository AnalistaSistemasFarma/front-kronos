import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * PUT /api/proyectos/[id]/archivos/order (2026-12-17): manual order of the project files.
 *   - owner and editor save the full order; readers get 403; archived projects 409;
 *   - the list must hold exactly the project files (409 when they changed meanwhile);
 *   - the change goes to the project audit (chat_project_event).
 */
const h = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  resolveProject: vi.fn(),
  event: vi.fn(),
  files: [] as { id_project_file: number }[],
  executeRaw: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../prisma', () => {
  const tx = {
    chatProjectFile: { findMany: vi.fn(async () => h.files) },
    $executeRaw: h.executeRaw,
  };
  return { prisma: { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) } };
});
vi.mock('../../chat/http', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../chat/http')>();
  return { ...real, resolveSessionUser: h.sessionUser };
});
vi.mock('../../chat/projects', () => ({ resolveProjectForUser: h.resolveProject }));
vi.mock('../cronograma', () => ({ registrarEvento: h.event })); // english-check-ignore: legacy export name

import { NextRequest } from 'next/server';
import { PUT } from '../../../app/api/proyectos/[id]/archivos/order/route';

const project = (role: 'owner' | 'editor' | 'reader', archived = false) => ({ idProject: 7, name: 'Regulatorio', idCompany: 3, profile: 'olp', role, archived });
const put = (body: unknown, id = '7') =>
  PUT(new NextRequest(`http://x/api/proyectos/${id}/archivos/order`, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.sessionUser.mockResolvedValue({ id: 'u-juan', email: 'juan.mora@gsslatam.com' });
  h.files = [{ id_project_file: 1 }, { id_project_file: 2 }, { id_project_file: 3 }];
  h.executeRaw.mockImplementation(async () => h.files.length);
});

describe('PUT /api/proyectos/[id]/archivos/order', () => {
  it('the editor saves the order: one UPDATE anchored to the project and one audit event', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    const r = await put({ fileIds: [3, 1, 2] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ saved: 3 });
    const [strings, json, idProject] = h.executeRaw.mock.calls[0];
    expect((strings as string[]).join('?')).toMatch(/UPDATE f SET f\.sort_order[\s\S]*OPENJSON[\s\S]*WHERE f\.id_project = /);
    expect(json).toBe('[3,1,2]');
    expect(idProject).toBe(7);
    expect(h.event).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ idProject: 7, entity: 'file', action: 'reorder', idUser: 'u-juan', via: 'web', changes: { order: [3, 1, 2] } }));
  });

  it('the owner can too', async () => {
    h.resolveProject.mockResolvedValue(project('owner'));
    expect((await put({ fileIds: [2, 3, 1] })).status).toBe(200);
  });

  it('a reader cannot (403) and nothing is written', async () => {
    h.resolveProject.mockResolvedValue(project('reader'));
    expect((await put({ fileIds: [3, 1, 2] })).status).toBe(403);
    expect(h.executeRaw).not.toHaveBeenCalled();
    expect(h.event).not.toHaveBeenCalled();
  });

  it('archived project: 409', async () => {
    h.resolveProject.mockResolvedValue(project('owner', true));
    expect((await put({ fileIds: [3, 1, 2] })).status).toBe(409);
  });

  it('bad body: 400', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    expect((await put({ fileIds: [1, 1, 2] })).status).toBe(400);
    expect((await put('not json')).status).toBe(400);
  });

  it('list that does not match the project files (another project id, missing or extra): 409', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    expect((await put({ fileIds: [3, 1, 99] })).status).toBe(409);
    expect((await put({ fileIds: [3, 1] })).status).toBe(409);
    expect(h.executeRaw).not.toHaveBeenCalled();
  });

  it('UPDATE count mismatch (a file vanished inside the transaction): 409 and no audit', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    h.executeRaw.mockResolvedValueOnce(2);
    expect((await put({ fileIds: [3, 1, 2] })).status).toBe(409);
    expect(h.event).not.toHaveBeenCalled();
  });

  it('no session 401; not a member 404; invalid id 400', async () => {
    h.sessionUser.mockResolvedValueOnce(null);
    expect((await put({ fileIds: [1] })).status).toBe(401);
    h.resolveProject.mockResolvedValueOnce(null);
    expect((await put({ fileIds: [1] })).status).toBe(404);
    expect((await put({ fileIds: [1] }, 'abc')).status).toBe(400);
  });

  it('unexpected error: 500', async () => {
    h.resolveProject.mockResolvedValue(project('editor'));
    h.executeRaw.mockRejectedValueOnce(new Error('boom'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await put({ fileIds: [3, 1, 2] })).status).toBe(500);
    spy.mockRestore();
  });
});
