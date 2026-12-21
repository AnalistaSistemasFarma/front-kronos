import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * OneDrive side of rename and move (2026-12-21) with Microsoft Graph mocked (global fetch):
 *   - a file is renamed keeping its unique prefix and moved with parentReference, failing on conflicts;
 *   - a 409 retries once with a new prefix; a missing item is reported, never invented;
 *   - folders are renamed by path, and only an EMPTY folder is deleted.
 */
vi.mock('../../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: vi.fn(async () => 'tok') }));
const ensure = vi.hoisted(() => vi.fn(async () => 'parent-new'));
vi.mock('../../onedrive/graphFolderUpload', () => ({ ensureOneDriveFolderPath: ensure }));

import { graphProjectDrive } from '../project-drive';
import { useGetMicrosoftToken } from '../../../components/microsoft-365/useGetMicrosoftToken';

const G = 'https://graph.example/users/x/drive/';
type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let answers: Response[] = [];
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  process.env.MICROSOFTGRAPHUSERROUTE = G;
  calls = [];
  answers = [];
  ensure.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
      const next = answers.shift();
      if (!next) throw new Error(`unexpected call ${url}`);
      return next;
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('relocateFile', () => {
  it('renames keeping the unique prefix and moves to the mirror folder, failing on conflicts', async () => {
    answers = [json(200, { id: 'it1', name: 'a1b2c3d4-viejo.pdf', parentReference: { id: 'parent-old' } }), json(200, { id: 'it1' })];
    const r = await graphProjectDrive.relocateFile('it1', { name: 'Nuevo #1.pdf', segments: ['CHAT-AGENTES', 'proyectos', '7', 'Artes'] });
    expect(r).toEqual({ status: 'ok', previous: { name: 'a1b2c3d4-viejo.pdf', parentId: 'parent-old' } });
    expect(ensure).toHaveBeenCalledWith('tok', ['CHAT-AGENTES', 'proyectos', '7', 'Artes']);
    expect(calls[1]).toEqual({
      url: `${G}items/it1?@microsoft.graph.conflictBehavior=fail`,
      method: 'PATCH',
      body: { name: 'a1b2c3d4-Nuevo 1.pdf', parentReference: { id: 'parent-new' } },
    });
  });

  it('does not call PATCH when nothing changes in OneDrive', async () => {
    ensure.mockResolvedValueOnce('parent-old');
    answers = [json(200, { id: 'it1', name: 'a1b2c3d4-igual.pdf', parentReference: { id: 'parent-old' } })];
    expect(await graphProjectDrive.relocateFile('it1', { name: 'igual.pdf', segments: ['X'] })).toMatchObject({ status: 'ok' });
    expect(calls).toHaveLength(1);
  });

  it('retries a 409 once with a new prefix', async () => {
    answers = [json(200, { id: 'it1', name: 'a1b2c3d4-viejo.pdf', parentReference: { id: 'p' } }), json(409), json(200)];
    expect(await graphProjectDrive.relocateFile('it1', { name: 'nuevo.pdf', segments: null })).toMatchObject({ status: 'ok' });
    expect(calls[1].body).toEqual({ name: 'a1b2c3d4-nuevo.pdf' });
    expect(calls[2].body?.name).toMatch(/^[A-Za-z0-9]{8}-nuevo\.pdf$/);
    expect(calls[2].body?.name).not.toBe('a1b2c3d4-nuevo.pdf');
    expect(ensure).not.toHaveBeenCalled();
  });

  it('reports a missing item (GET or PATCH 404) and throws on other errors', async () => {
    answers = [json(404)];
    expect(await graphProjectDrive.relocateFile('gone', { name: 'x.pdf', segments: null })).toEqual({ status: 'missing' });
    answers = [json(200, { id: 'it1', name: 'a-x.pdf' }), json(404)];
    expect(await graphProjectDrive.relocateFile('it1', { name: 'y.pdf', segments: null })).toEqual({ status: 'missing' });
    answers = [json(200, { id: 'it1', name: 'a-x.pdf' }), json(503)];
    await expect(graphProjectDrive.relocateFile('it1', { name: 'y.pdf', segments: null })).rejects.toThrow(/HTTP 503/);
    answers = [json(500)];
    await expect(graphProjectDrive.relocateFile('it1', { name: 'y.pdf', segments: null })).rejects.toThrow(/HTTP 500/);
  });

  it('fails clearly without a Graph route or a token', async () => {
    delete process.env.MICROSOFTGRAPHUSERROUTE;
    await expect(graphProjectDrive.relocateFile('it1', { name: 'y.pdf', segments: null })).rejects.toThrow(/MICROSOFTGRAPHUSERROUTE/);
    process.env.MICROSOFTGRAPHUSERROUTE = G;
    vi.mocked(useGetMicrosoftToken).mockResolvedValueOnce(null as unknown as string);
    await expect(graphProjectDrive.relocateFile('it1', { name: 'y.pdf', segments: null })).rejects.toThrow(/token/);
  });
});

describe('restoreFile', () => {
  it('puts the name and the parent back, and never throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers = [json(200)];
    await graphProjectDrive.restoreFile('it1', { name: 'a-viejo.pdf', parentId: 'p0' });
    expect(calls[0].body).toEqual({ name: 'a-viejo.pdf', parentReference: { id: 'p0' } });
    answers = [json(500)];
    await graphProjectDrive.restoreFile('it1', { name: 'a-viejo.pdf', parentId: null });
    expect(calls[1].body).toEqual({ name: 'a-viejo.pdf' });
    await graphProjectDrive.restoreFile('it1', { name: 'a', parentId: null }); // fetch throws: no answer left
    expect(err).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });
});

describe('folders', () => {
  it('renames by path (encoded), and reports missing and conflict', async () => {
    answers = [json(200, { id: 'f1', name: 'Lote 3' }), json(200)];
    expect(await graphProjectDrive.renameFolder(['CHAT-AGENTES', 'proyectos', '7', 'Lote 3'], 'Lote 4')).toBe('ok');
    expect(calls[0].url).toBe(`${G}root:/CHAT-AGENTES/proyectos/7/Lote%203`);
    expect(calls[1]).toMatchObject({ method: 'PATCH', body: { name: 'Lote 4' } });
    answers = [json(404)];
    expect(await graphProjectDrive.renameFolder(['X'], 'Y')).toBe('missing');
    answers = [json(200, { id: 'f1' }), json(409)];
    expect(await graphProjectDrive.renameFolder(['X'], 'Y')).toBe('conflict');
    answers = [json(200, { id: 'f1' }), json(404)];
    expect(await graphProjectDrive.renameFolder(['X'], 'Y')).toBe('missing');
    answers = [json(200, { id: 'f1' }), json(500)];
    await expect(graphProjectDrive.renameFolder(['X'], 'Y')).rejects.toThrow(/HTTP 500/);
  });

  it('ensureFolder creates the path with the token', async () => {
    await graphProjectDrive.ensureFolder(['A', 'B']);
    expect(ensure).toHaveBeenCalledWith('tok', ['A', 'B']);
  });

  it('deletes only an existing EMPTY folder', async () => {
    answers = [json(200, { id: 'f1', folder: { childCount: 0 } }), new Response(null, { status: 204 })];
    await graphProjectDrive.deleteFolderIfEmpty(['A']);
    expect(calls[1]).toMatchObject({ url: `${G}items/f1`, method: 'DELETE' });
    calls = [];
    answers = [json(200, { id: 'f1', folder: { childCount: 2 } })];
    await graphProjectDrive.deleteFolderIfEmpty(['A']);
    answers = [json(404)];
    await graphProjectDrive.deleteFolderIfEmpty(['A']);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    answers = [json(200, { id: 'f1', folder: { childCount: 0 } }), json(500)];
    await expect(graphProjectDrive.deleteFolderIfEmpty(['A'])).rejects.toThrow(/HTTP 500/);
  });
});
