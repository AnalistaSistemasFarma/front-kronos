import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { requestReading } from '../../../../lib/legalizations/readingTask';
import { cleanRows, createLegalizationDraft, legalizationAccess, readLegalizationView, saveRows } from '../../../../lib/legalizations/draftService';

// api-auth-audit: permission legalizationAccess() (lib/legalizations/draftService.ts) gates GET (requester, task assignee, process owner, admin) and POST (the same without the requester)
/**
 * Legalization of a payment request. GET ?requestId=N shows it. POST { requestId, rows? } saves the corrected rows, if
 * they come, and creates the SAP draft. POST { requestId, read: true } gives the invoices to the agent again.
 */

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

async function handle(requestId: number, body: { rows?: unknown; read?: unknown } | null) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Falta requestId' }, { status: 400 });
  try {
    let access = await legalizationAccess(requestId, user.id);
    if (!access) {
      if (body) return NextResponse.json({ error: 'La solicitud no es una legalización o todavía no está autorizada.' }, { status: 409 });
      return NextResponse.json({ applies: false }, { headers: NO_STORE });
    }
    if (!access.canRead || (body && !access.canCreate)) return NextResponse.json({ error: 'Sin acceso a esta solicitud' }, { status: 403 });
    if (body) {
      // With a draft in SAP nothing changes here: it is corrected there.
      if ((body.read || body.rows !== undefined) && (await readLegalizationView(access)).draft) {
        return NextResponse.json({ error: 'La legalización ya tiene un borrador en SAP. Corríjala allá.' }, { status: 409 });
      }
      if (body.read) {
        if (!(await requestReading(access.legalization))) return NextResponse.json({ error: 'La tarea de lectura no tiene un asistente asignado.' }, { status: 409 });
        return NextResponse.json(await readLegalizationView(access), { headers: NO_STORE });
      }
      if (body.rows !== undefined) {
        const rows = cleanRows(body.rows, access.legalization.columns);
        if (!rows?.length) return NextResponse.json({ error: 'Las facturas no son válidas.' }, { status: 400 });
        await saveRows(access.legalization, rows);
      }
      await createLegalizationDraft(requestId, 'user');
      access = (await legalizationAccess(requestId, user.id)) ?? access;
    }
    return NextResponse.json(await readLegalizationView(access), { headers: NO_STORE });
  } catch (error) {
    console.error('Legalizations: draft error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const GET = (request: NextRequest) => handle(Number(request.nextUrl.searchParams.get('requestId')), null);

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { requestId?: unknown; rows?: unknown; read?: unknown } | null;
  return handle(Number(body?.requestId), body ?? {});
}
