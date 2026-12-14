import { NextRequest, NextResponse } from 'next/server';
import { verifyMcpNotifySecret } from '../../../../../lib/chat/agent-initiated';
import { AgentOfferRejection, createAgentDraftOffer, MAX_AGENT_OFFER_BODY_BYTES, parseAgentOfferBody, salesAgentSecret } from '../../../../../lib/sales/agentDraftOffer';
import { SapError } from '../../../../../lib/sap/serviceLayer';

export const dynamic = 'force-dynamic';

/**
 * Sales offer DRAFT on behalf of a person, requested by a SynerLink assistant through kronos-mcp
 * (kronos_create_sales_offer_draft, 2026-12-14). Same path as «Guardar en borrador» of the sales form;
 * see lib/sales/agentDraftOffer.ts for every check.
 *
 *   POST /api/sales/offers/agent-draft
 *   x-sales-mcp-secret: <SALES_AGENT_OFFER_SECRET>
 *   { agentCode, companyId, conversationId, messageId, userId, header, lines, validateOnly? }
 *
 * SECURITY: shared secret compared in constant time; 404 when it is not configured. The person is never
 * trusted from the body alone: the message must be hers, recent and addressed to that assistant, and she
 * must have the assistant and «Ventas · Gestionar ofertas» in the company.
 */
export async function POST(request: NextRequest) {
  const secret = salesAgentSecret();
  if (!secret) return NextResponse.json({ error: 'No encontrado.' }, { status: 404 });
  if (!verifyMcpNotifySecret(request.headers.get('x-sales-mcp-secret'), secret)) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
  }
  try {
    const raw = await request.text();
    if (raw.length > MAX_AGENT_OFFER_BODY_BYTES) return NextResponse.json({ error: 'Cuerpo demasiado grande.' }, { status: 413 });
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 });
    }
    const parsed = parseAgentOfferBody(body);
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const result = await createAgentDraftOffer(parsed.input);
    return NextResponse.json({ ok: true, ...result }, { status: 'validateOnly' in result ? 200 : 201 });
  } catch (error) {
    if (error instanceof AgentOfferRejection) return NextResponse.json({ error: error.message, errors: error.errors }, { status: error.status });
    if (error instanceof SapError) return NextResponse.json({ error: error.friendly }, { status: error.status >= 400 && error.status < 600 ? error.status : 502 });
    console.error('Error creating the assistant sales offer draft:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
