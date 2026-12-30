import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { cleanRows, createLegalizationDraft, legalizationAccess, readLegalizationView, saveRows } from '../../../../lib/legalizations/draftService';

// api-auth-audit: permission legalizationAccess() (lib/legalizations/draftService.ts) gates GET (requester, task assignee, process owner, admin) and POST (the same without the requester)
/**
 * Legalization of a payment request, in the task of accounting. GET ?requestId=N shows it.
 * POST { requestId, rows? } saves the invoices that were read, if they come, and creates the SAP draft.
 */

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

async function handle(requestId: number, body: { rows?: unknown } | null) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Falta requestId' }, { status: 400 });
  try {
    let access = await legalizationAccess(requestId, user.id);
    if (!access) {
      if (body) return NextResponse.json({ error: 'La solicitud no es una legalización o no ha llegado a Contabilidad.' }, { status: 409 });
      return NextResponse.json({ applies: false }, { headers: NO_STORE });
    }
    if (!access.canRead || (body && !access.canCreate)) return NextResponse.json({ error: 'Sin acceso a esta solicitud' }, { status: 403 });
    if (body) {
      if (body.rows !== undefined) {
        const rows = cleanRows(body.rows, access.legalization.columns);
        if (!rows?.length) return NextResponse.json({ error: 'Las facturas no son válidas.' }, { status: 400 });
        // The table says what the draft has: with a draft in SAP it does not change here.
        if ((await readLegalizationView(access)).draft) return NextResponse.json({ error: 'La legalización ya tiene un borrador en SAP. Corríjala allá.' }, { status: 409 });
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
  const body = (await request.json().catch(() => null)) as { requestId?: unknown; rows?: unknown } | null;
  return handle(Number(body?.requestId), body ?? {});
}
