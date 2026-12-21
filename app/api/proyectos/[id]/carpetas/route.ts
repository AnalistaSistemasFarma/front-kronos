import { NextRequest } from 'next/server';
import { jsonNoStore, serverError } from '../../../../../lib/chat/http';
import { guardProject } from '../../../../../lib/chat/projects-guard';
import { ProyectoError } from '../../../../../lib/proyectos/acciones';
import { createProjectFolder, deleteProjectFolder, renameProjectFolder } from '../../../../../lib/proyectos/file-manage-db';

export const dynamic = 'force-dynamic';

/**
 * FOLDERS of the project files (2026-11-06; rename and audit 2026-12-21). Owner or editor; readers 403,
 * archived project 409. Every change goes to chat_project_event and to the OneDrive mirror.
 *   POST   { path }         creates the folder (and its parents).
 *   PATCH  { path, name }   renames the folder; its subfolders and files follow it.
 *   DELETE ?path=           removes an EMPTY folder (no files in it or in its subfolders) and its subfolders.
 */
function failed(label: string, error: unknown) {
  if (error instanceof ProyectoError) return jsonNoStore({ error: error.message }, { status: error.status });
  return serverError(label, error);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id);
    if ('response' in guard) return guard.response;
    const body = (await request.json().catch(() => null)) as { path?: unknown } | null;
    return jsonNoStore(await createProjectFolder(guard.user, guard.project, body?.path), { status: 201 });
  } catch (error) {
    return failed('POST /api/proyectos/[id]/carpetas', error);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id);
    if ('response' in guard) return guard.response;
    const body = await request.json().catch(() => null);
    return jsonNoStore(await renameProjectFolder(guard.user, guard.project, body));
  } catch (error) {
    return failed('PATCH /api/proyectos/[id]/carpetas', error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id);
    if ('response' in guard) return guard.response;
    return jsonNoStore(await deleteProjectFolder(guard.user, guard.project, new URL(request.url).searchParams.get('path')));
  } catch (error) {
    return failed('DELETE /api/proyectos/[id]/carpetas', error);
  }
}
