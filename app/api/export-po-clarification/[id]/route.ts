import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../lib/export-po-clarification/access';
import { getClarification } from '../../../../lib/export-po-clarification/data';

/**
 * GET /api/export-po-clarification/:id — single grid of one clarification (products × areas)
 * and its tasks. Only answers when the request belongs to the clarification workflow.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    if (!(await hasClarificationAccess(email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
    }
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }
    const data = await getClarification(id);
    if (!data) return NextResponse.json({ error: 'No se encontró la aclaración' }, { status: 404 });
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Error loading export PO clarification detail:', error);
    return NextResponse.json({ error: 'No se pudo cargar la información' }, { status: 500 });
  }
}
