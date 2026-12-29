import { NextRequest } from 'next/server';
import { jsonNoStore, serverError } from '../../../../../../lib/chat/http';
import { guardProject } from '../../../../../../lib/chat/projects-guard';
import { pendingFileProposals } from '../../../../../../lib/proyectos/propuestas';

export const dynamic = 'force-dynamic';

/**
 * GET: pending proposals of the agents to organize the files, with every folder and move. Any member.
 * They are decided at POST /api/proyectos/[id]/propuestas/[proposalId] (owner or editor).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id, { allowArchived: true });
    if ('response' in guard) return guard.response;
    return jsonNoStore({ proposals: await pendingFileProposals(guard.user, guard.project) });
  } catch (error) {
    return serverError('GET /api/proyectos/[id]/archivos/proposals', error);
  }
}
