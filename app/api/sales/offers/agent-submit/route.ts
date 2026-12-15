import { NextRequest, NextResponse } from 'next/server';
import { verifyMcpNotifySecret } from '../../../../../lib/chat/agent-initiated';
import { salesAgentSecret } from '../../../../../lib/sales/agentDraftOffer';
import { AgentSubmitRejection, parseAgentSubmitBody, submitAgentDrafts } from '../../../../../lib/sales/agentSubmitDrafts';
import { SapError } from '../../../../../lib/sap/serviceLayer';

export const dynamic = 'force-dynamic';
/** Up to 30 drafts, sequential, plus a short wait for the flow's own evaluation. */
export const maxDuration = 600;

/**
 * Simulates or sends to the flow the person's sales offer DRAFTS, requested by a SynerLink assistant through
 * kronos-mcp (kronos_submit_sales_offer_drafts, 2026-12-15). Same «Enviar» as «Mis ofertas en borrador»;
 * see lib/sales/agentSubmitDrafts.ts for every check.
 *
 *   POST /api/sales/offers/agent-submit
 *   x-sales-mcp-secret: <SALES_AGENT_OFFER_SECRET>
 *   { agentCode, companyId, conversationId, messageId, userId, requestIds?, draftIds?, dryRun? }
 *
 * SECURITY: shared secret compared in constant time; 404 when it is not configured. The person is checked
 * again from the message; a real send needs her confirmation message with exactly the same requests.
 */
export async function POST(request: NextRequest) {
  const secret = salesAgentSecret();
  if (!secret) return NextResponse.json({ error: 'No encontrado.' }, { status: 404 });
  if (!verifyMcpNotifySecret(request.headers.get('x-sales-mcp-secret'), secret)) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
  }
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return NextResponse.json({ error: 'Cuerpo demasiado grande.' }, { status: 413 });
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 });
    }
    const parsed = parseAgentSubmitBody(body);
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const result = await submitAgentDrafts(parsed.input);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof AgentSubmitRejection) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status >= 400 && error.status < 600 ? error.status : 502 });
    console.error('Error submitting the assistant sales offer drafts:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
