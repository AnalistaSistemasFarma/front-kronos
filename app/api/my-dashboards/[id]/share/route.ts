import { NextRequest, NextResponse } from 'next/server';
import { requestShare } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';

/**
 * POST { emails: string[] | string, reason? } -> { requestId, pending, skipped }
 * Does NOT share: it creates a SynerLink request in the GSS workflow "Solicitud para compartir tablero"
 * and PENDING access rows. An administrator approves them (POST /api/my-dashboards/access/[accessId]).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Tablero inválido' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => ({}));
    const result = await requestShare(dbDeps, viewer, { pageId: id, emails: body?.emails, reason: body?.reason });
    return NextResponse.json(result, { status: 201, headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'POST share');
  }
}
