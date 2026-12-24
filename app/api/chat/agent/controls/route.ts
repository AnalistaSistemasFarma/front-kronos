import { NextRequest } from 'next/server';
import { authenticateAgent } from '../../../../../lib/chat/agent-auth';
import { extractBearer } from '../../../../../lib/chat/agent-keys';
import { badRequest, jsonNoStore, readJsonBody, serverError, unauthorized } from '../../../../../lib/chat/http';
import { validateReport } from '../../../../../lib/agent-controls/report';
import { saveLinkCalls } from '../../../../../lib/agent-controls/link-store';
import { saveMemoryReads } from '../../../../../lib/agent-controls/memory-store';
import { AgentControlsError, saveReport, signedControls } from '../../../../../lib/agent-controls/store';

export const dynamic = 'force-dynamic';

/**
 * Controls of the agent that calls, with its own key.
 *
 * GET  → { payload, signature }: `payload` is a JSON text and `signature` its HMAC-SHA256 with the key of the agent.
 * POST → the version the runtime applies, its base policy, today's use and the refused attempts (counts only).
 */
function failure(where: string, error: unknown) {
  if (error instanceof AgentControlsError) return jsonNoStore({ error: error.message }, { status: error.status });
  return serverError(where, error);
}

export async function GET(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    const key = extractBearer(request.headers.get('authorization'));
    if (!agent || !key) return unauthorized();
    return jsonNoStore(await signedControls(agent.code, key));
  } catch (error) {
    return failure('GET /api/chat/agent/controls', error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request);
    if (!agent) return unauthorized();
    const report = validateReport(await readJsonBody(request));
    if (!report) return badRequest('El reporte no es válido.');
    await saveReport(agent.idAgent, report);
    await saveMemoryReads(agent.idAgent, report.memoryReads ?? []);
    await saveLinkCalls(agent.idAgent, report.linkCalls ?? []);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return failure('POST /api/chat/agent/controls', error);
  }
}
