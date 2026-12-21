import { NextRequest } from 'next/server';
import { jsonNoStore, serverError } from '../../../../../../lib/chat/http';
import { guardProject } from '../../../../../../lib/chat/projects-guard';
import { projectFileHistory } from '../../../../../../lib/proyectos/file-manage-db';

export const dynamic = 'force-dynamic';

/** GET: latest 50 changes of the project files (rename, move, order, folders). Any member, also archived. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id, { allowArchived: true });
    if ('response' in guard) return guard.response;
    return jsonNoStore({ events: await projectFileHistory(guard.project) });
  } catch (error) {
    return serverError('GET /api/proyectos/[id]/archivos/history', error);
  }
}
