import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../auth/[...nextauth]/route';
import { canViewApiSapInfo } from '../../../lib/api-sap-status/access';
import { getApiSapStatus } from '../../../lib/api-sap-status/probe';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** GET /api/api-sap-status — estado de los servidores de la API SAP (solo lectura). */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
    }
    if (!(await canViewApiSapInfo(session.user.email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403, headers: NO_STORE });
    }
    return NextResponse.json(await getApiSapStatus(), { headers: NO_STORE });
  } catch (error) {
    console.error('[api-sap-status]', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
