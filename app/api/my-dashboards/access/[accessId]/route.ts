import { NextRequest, NextResponse } from 'next/server';
import { decideShareRequest } from '../../../../../lib/my-dashboards/service';
import { dbDeps, errorResponse, NO_STORE, parseId, sessionViewer } from '../../../../../lib/my-dashboards/server';

/** POST { decision: 'approve' | 'reject' } — pilot manual approval of a pending share (administrators only). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ accessId: string }> }) {
  try {
    const viewer = await sessionViewer();
    if (!viewer) return NextResponse.json({ error: 'No autenticado' }, { status: 401, headers: NO_STORE });
    const id = parseId((await params).accessId);
    if (!id) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400, headers: NO_STORE });
    const body = await request.json().catch(() => ({}));
    await decideShareRequest(dbDeps, viewer, id, body?.decision);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, 'POST decision');
  }
}
