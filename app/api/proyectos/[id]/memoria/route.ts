import { NextRequest } from 'next/server';
import { badRequest, forbidden, jsonNoStore, readJsonBody, serverError } from '../../../../../lib/chat/http';
import { archivedProject, guardProject } from '../../../../../lib/chat/projects-guard';
import { capabilitiesFor } from '../../../../../lib/chat/projects-rules';
import { hoyBogota } from '../../../../../lib/proyectos/cronograma-rules';
import { addMemory, correctMemory, eraseMemory, listProjectMemory, memoryHistory, MemoryError } from '../../../../../lib/proyectos/project-memory';
import { validateMemory } from '../../../../../lib/proyectos/project-memory-rules';

export const dynamic = 'force-dynamic';

/**
 * MEMORY of a project: what its agents remember. Every member sees it; owners and editors correct it.
 *
 *   GET    { items[], history[], canEdit, canErase }   items: also what is no longer valid
 *   POST   { kind, body, responsible?, date? }
 *   PATCH  { id, action: 'edit' | 'resolved' | 'removed' | 'erase', kind?, body?, responsible?, date? }   erase: only the owner, in any state
 */
type Ctx = { params: Promise<{ id: string }> };

const failure = (where: string, error: unknown) => (error instanceof MemoryError ? jsonNoStore({ error: error.message }, { status: error.status }) : serverError(where, error));

export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const guard = await guardProject((await params).id, { allowArchived: true });
    if ('response' in guard) return guard.response;
    const { idProject, role, archived } = guard.project;
    const [items, history] = await Promise.all([listProjectMemory(idProject, true), memoryHistory(idProject)]);
    return jsonNoStore({ items, history, canEdit: !archived && capabilitiesFor(role).contribute, canErase: !archived && capabilitiesFor(role).removeAny });
  } catch (error) {
    return failure('GET /api/proyectos/[id]/memoria', error);
  }
}

async function editor(params: Ctx['params']) {
  const guard = await guardProject((await params).id);
  if ('response' in guard) return guard;
  if (guard.project.archived) return { response: archivedProject() };
  if (!capabilitiesFor(guard.project.role).contribute) return { response: forbidden('Solo el dueño y los editores corrigen la memoria del proyecto.') };
  return guard;
}

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const guard = await editor(params);
    if ('response' in guard) return guard.response;
    const body = await readJsonBody(request);
    const memory = body ? validateMemory(body, hoyBogota()) : { error: 'Solicitud no válida.' };
    if ('error' in memory) return badRequest(memory.error);
    await addMemory(guard.project.idProject, memory.value, guard.user.email);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return failure('POST /api/proyectos/[id]/memoria', error);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const guard = await editor(params);
    if ('response' in guard) return guard.response;
    const body = await readJsonBody(request);
    const id = body?.id;
    if (!body || typeof id !== 'number' || !Number.isInteger(id)) return badRequest('Solicitud no válida.');
    if (body.action === 'erase') {
      if (!capabilitiesFor(guard.project.role).removeAny) return forbidden('Solo el dueño del proyecto borra un recuerdo definitivamente.');
      await eraseMemory(guard.project.idProject, id, guard.user.email);
      return jsonNoStore({ ok: true });
    }
    if (body.action === 'resolved' || body.action === 'removed') {
      await correctMemory(guard.project.idProject, id, body.action, guard.user.email);
      return jsonNoStore({ ok: true });
    }
    if (body.action !== 'edit') return badRequest('Acción desconocida.');
    const memory = validateMemory(body, hoyBogota());
    if ('error' in memory) return badRequest(memory.error);
    await correctMemory(guard.project.idProject, id, memory.value, guard.user.email);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return failure('PATCH /api/proyectos/[id]/memoria', error);
  }
}
