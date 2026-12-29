import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../../../lib/export-po-clarification/access';
import { canPublishToPortal } from '../../../../../../lib/portal-publications/access';
import { revokePublication } from '../../../../../../lib/portal-publications/db';

/**
 * DELETE /api/export-po-clarification/:id/publications/:publicationId — withdraws a document
 * from the portal (the third party stops seeing it at once). The row is kept for the audit.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; publicationId: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email ?? '';
    if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    if (!(await hasClarificationAccess(email)) || !(await canPublishToPortal(email))) {
      return NextResponse.json({ error: 'No tiene permiso para retirar publicaciones' }, { status: 403 });
    }
    const p = await params;
    const id = Number(p.id);
    const publicationId = Number(p.publicationId);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(publicationId) || publicationId <= 0) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }
    const done = await revokePublication(publicationId, id, email);
    if (!done) return NextResponse.json({ error: 'La publicación ya no está activa' }, { status: 404 });
    console.info(`[portal-publications] request=${id} revoked=${publicationId} by=${email}`);
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Error withdrawing a portal publication:', error);
    return NextResponse.json({ error: 'No se pudo retirar la publicación' }, { status: 500 });
  }
}
