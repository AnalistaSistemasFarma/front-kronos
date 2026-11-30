import { NextRequest } from 'next/server';
import { authenticateAgent } from '../../../../../../lib/chat/agent-auth';
import { badRequest, jsonNoStore, readMessageRequest, rejectOversizedBody, serverError, unauthorized } from '../../../../../../lib/chat/http';
import { assertAgentProjectConversation } from '../../../../../../lib/chat/projects';
import { errorDeProyecto } from '../../../../../../lib/proyectos/acciones';
import { MAX_BYTES_MATRIZ } from '../../../../../../lib/proyectos/matrices';
import { MAX_AGENT_MATRICES_PER_TURN, uploadAgentMatrices } from '../../../../../../lib/proyectos/matrices-agente';

export const dynamic = 'force-dynamic';

const MATRIX_EXTENSION = /\.(xlsx|xlsm|csv)$/i;

/**
 * Matrices that the AGENT creates or updates from a project conversation (2026-11-30).
 *
 *   POST /api/chat/agent/projects/matrices
 *   Authorization: Bearer <agent key with scope "projects">
 *   multipart/form-data: idConversation, files (up to 5 .xlsx/.csv, 25 MB each)
 *
 * The agent comes from the key; the conversation must be a project conversation of this agent
 * (404 otherwise). The permission rules live in lib/proyectos/matrices-agente.ts.
 * Answers { results: [{ fileName, ok, idMatrix, name, versionNo, created, error }] }.
 */
export async function POST(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    if (!agent) return unauthorized();
    const notFound = () => jsonNoStore({ error: 'Conversación no encontrada.' }, { status: 404 });
    if (agent.scope !== 'projects') return notFound();

    const oversized = rejectOversizedBody(request);
    if (oversized) return oversized;

    const payload = await readMessageRequest(request);
    if (!payload?.form) return badRequest('Envíe las matrices como multipart/form-data (campos idConversation y files).');
    const rawId = payload.fields.idConversation;
    const idConversation = typeof rawId === 'string' && /^\d{1,10}$/.test(rawId.trim()) ? Number(rawId.trim()) : rawId;
    const conv = await assertAgentProjectConversation(agent.idAgent, idConversation);
    if (!conv) return notFound();

    const entries = payload.form.getAll('files').filter((v): v is File => v instanceof File);
    if (entries.length === 0) return badRequest('No llegó ningún archivo.');
    if (entries.length > MAX_AGENT_MATRICES_PER_TURN) return badRequest(`Máximo ${MAX_AGENT_MATRICES_PER_TURN} matrices por turno.`);
    for (const f of entries) {
      if (!MATRIX_EXTENSION.test(f.name)) return badRequest(`«${f.name}» no es una matriz (.xlsx o .csv).`);
      if (f.size > MAX_BYTES_MATRIZ) return badRequest(`«${f.name}» pasa de 25 MB.`);
    }
    const files = await Promise.all(entries.map(async (f) => ({ fileName: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));

    const results = await uploadAgentMatrices(agent.idAgent, { id: conv.id, idProject: conv.idProject }, files);
    return jsonNoStore({ results }, { status: results.some((r) => r.ok) ? 201 : 422 });
  } catch (error) {
    const e = errorDeProyecto(error);
    if (e) return jsonNoStore({ error: e.error }, { status: e.status });
    return serverError('POST /api/chat/agent/projects/matrices', error);
  }
}
