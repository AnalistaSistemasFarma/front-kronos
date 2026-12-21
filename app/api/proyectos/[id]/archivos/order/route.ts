import { NextRequest } from 'next/server';
import { jsonNoStore, serverError } from '../../../../../../lib/chat/http';
import { guardProject } from '../../../../../../lib/chat/projects-guard';
import { ProyectoError } from '../../../../../../lib/proyectos/acciones';
import { saveProjectFileOrder } from '../../../../../../lib/proyectos/file-order-db';

export const dynamic = 'force-dynamic';

/**
 * ORDER of the project files (2026-12-17).
 *   PUT { fileIds: number[] } saves the order of EVERY file of the project, shared by all members.
 *       Owner or editor; readers get 403. A list that no longer matches the files gets 409.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id);
    if ('response' in guard) return guard.response;
    const body = await request.json().catch(() => null);
    const r = await saveProjectFileOrder(guard.user, guard.project, body);
    return jsonNoStore(r);
  } catch (error) {
    if (error instanceof ProyectoError) return jsonNoStore({ error: error.message }, { status: error.status });
    return serverError('PUT /api/proyectos/[id]/archivos/order', error);
  }
}
