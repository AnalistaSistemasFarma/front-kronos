/**
 * MATRICES CREATED OR UPDATED BY AN AGENT (2026-11-30, Nicolás Rivera: «para eso lo hicimos,
 * para que puedas consumir información de las matrices y actualizarlas también»).
 *
 * The thread bridge uploads what the agent left in ./trabajo/matrices/ at the end of a turn.
 * Rules:
 *  - The agent comes from the bridge key and must be designated in the project of the
 *    conversation (assertAgentProjectConversation, checked by the route).
 *  - The person who wrote the last message of the conversation must be OWNER or EDITOR of the
 *    project (same permission that uploading a matrix by hand requires). A reader cannot make an
 *    agent overwrite a matrix.
 *  - Same name (case-insensitive, without a trailing date) as an active matrix -> new VERSION
 *    of that matrix; otherwise a new matrix. Nothing is overwritten: the history keeps every version.
 *  - The version is recorded with id_agent, so the tab shows «subida por <agente> (agente)».
 */
import { prisma } from '../prisma';
import { capabilitiesFor } from '../chat/projects-rules';
import { resolveProjectForUser } from '../chat/projects';
import { ProyectoError } from './acciones';
import { subirMatriz } from './matrices';
import { nombreDesdeArchivo } from './matrices-rules';

export const MAX_AGENT_MATRICES_PER_TURN = 5;

/** Matrix name for an agent file: the file name without extension and without a trailing date. */
export function agentMatrixName(fileName: string): string {
  const base = nombreDesdeArchivo(fileName)
    .replace(/[\s_-]*\(?\d{4}-\d{2}-\d{2}\)?$/, '')
    .replace(/-+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || nombreDesdeArchivo(fileName);
}

export interface AgentMatrixFile {
  fileName: string;
  bytes: Uint8Array;
}

export interface AgentMatrixResult {
  fileName: string;
  ok: boolean;
  idMatrix?: number;
  name?: string;
  versionNo?: number;
  created?: boolean;
  error?: string;
}

export async function uploadAgentMatrices(
  idAgent: number,
  conv: { id: number; idProject: number },
  files: AgentMatrixFile[]
): Promise<AgentMatrixResult[]> {
  if (files.length === 0) throw new ProyectoError('No llegó ningún archivo.', 400);
  if (files.length > MAX_AGENT_MATRICES_PER_TURN) {
    throw new ProyectoError(`Máximo ${MAX_AGENT_MATRICES_PER_TURN} matrices por turno.`, 400);
  }

  const lastHuman = await prisma.chatMessage.findFirst({
    where: { id_conversation: conv.id, role: 'user', id_user_author: { not: null } },
    orderBy: { id: 'desc' },
    select: { id_user_author: true },
  });
  const person = lastHuman?.id_user_author
    ? await prisma.user.findUnique({ where: { id: lastHuman.id_user_author }, select: { id: true, email: true, isActive: true } })
    : null;
  const access = person?.isActive && person.email ? await resolveProjectForUser({ id: person.id, email: person.email }, conv.idProject) : null;
  if (!access || access.archived || !capabilitiesFor(access.role).write) {
    throw new ProyectoError('Solo se suben matrices cuando lo pide un dueño o editor del proyecto.', 403);
  }

  const active = await prisma.chatProjectMatrix.findMany({
    where: { id_project: conv.idProject, archived: false },
    select: { id_matrix: true, name: true },
  });
  const byName = new Map(active.map((m) => [m.name.trim().toLowerCase(), m.id_matrix]));

  const results: AgentMatrixResult[] = [];
  for (const f of files) {
    const name = agentMatrixName(f.fileName);
    const idMatrix = byName.get(name.toLowerCase()) ?? null;
    try {
      const r = await subirMatriz(access, { idAgent }, { fileName: f.fileName, bytes: f.bytes, idMatrix, nombre: name });
      byName.set(name.toLowerCase(), r.idMatrix);
      results.push({ fileName: f.fileName, ok: true, idMatrix: r.idMatrix, name, versionNo: r.versionNo, created: !idMatrix });
    } catch (error) {
      const message = error instanceof ProyectoError ? error.message : 'No se pudo guardar la matriz.';
      if (!(error instanceof ProyectoError)) console.error('[proyectos] agent matrix upload failed:', error);
      results.push({ fileName: f.fileName, ok: false, name, error: message });
    }
  }
  return results;
}
