import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../lib/export-po-clarification/access';
import { listClarifications } from '../../../lib/export-po-clarification/data';

/**
 * GET /api/export-po-clarification — export purchase order clarifications (workflow
 * «Aclaración de la orden de compra - Exportaciones») with their per-area progress.
 * Read only. Requires the '/process/export-po-clarification' subprocess or admin.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    if (!(await hasClarificationAccess(email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
    }
    const data = await listClarifications();
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Error listing export PO clarifications:', error);
    return NextResponse.json({ error: 'No se pudo cargar la información' }, { status: 500 });
  }
}
