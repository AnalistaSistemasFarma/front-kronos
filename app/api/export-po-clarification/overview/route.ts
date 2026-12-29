import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../lib/export-po-clarification/access';
import { getClarificationOverview } from '../../../../lib/export-po-clarification/overviewData';

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    if (!(await hasClarificationAccess(email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
    }
    return NextResponse.json(await getClarificationOverview(email), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Error loading export clarification overview:', error);
    return NextResponse.json({ error: 'No se pudo cargar la información' }, { status: 500 });
  }
}
