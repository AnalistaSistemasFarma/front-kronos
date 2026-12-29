import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../../lib/export-po-clarification/access';
import { getClarification } from '../../../../../lib/export-po-clarification/data';
import { isClarificationWorkspaceInstalled } from '../../../../../lib/export-po-clarification/overviewData';
import { buildClarificationPdf } from '../../../../../lib/export-po-clarification/pdf';
import { withMssqlPool } from '../../../../../lib/mssqlPool';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    if (!(await hasClarificationAccess(email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
    }
    if (!(await withMssqlPool(isClarificationWorkspaceInstalled))) {
      return NextResponse.json({ error: 'El PDF aún no está habilitado en este ambiente' }, { status: 403 });
    }
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }
    const detail = await getClarification(id);
    if (!detail) return NextResponse.json({ error: 'No se encontró la aclaración' }, { status: 404 });
    const pdf = await buildClarificationPdf(detail, detail.row.statusCode === 2);
    const filename = `GCV-04-FR-015-${(detail.row.consecutive || String(id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Error generating export clarification PDF:', error);
    return NextResponse.json({ error: 'No se pudo generar el PDF' }, { status: 500 });
  }
}
