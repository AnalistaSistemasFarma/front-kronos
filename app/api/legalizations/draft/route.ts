import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { createLegalizationDraft, draftAccess, readDraftView, readPendingSuppliers } from '../../../../lib/legalizations/draftService';
import { runSapExecutors } from '../../../../lib/workflow-sap/engine';

// api-auth-audit: permission draftAccess() (lib/legalizations/draftService.ts) gates GET (requester, task assignee, process owner, admin) and POST (the same without the requester)
/** Legalization draft of a payment request. GET ?requestId=N shows it. POST { requestId } tries to create it again. */

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

async function handle(requestId: number, create: boolean) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Falta requestId' }, { status: 400 });
  try {
    const access = await draftAccess(requestId, user);
    if (!access.canRead || (create && !access.canCreate)) return NextResponse.json({ error: 'Sin acceso a esta solicitud' }, { status: 403 });
    if (!access.applies) {
      if (create) return NextResponse.json({ error: 'La solicitud no está autorizada o no es una legalización.' }, { status: 409 });
      return NextResponse.json({ applies: false }, { headers: NO_STORE });
    }
    if (access.waitingSuppliers) {
      return NextResponse.json({ applies: true, canCreate: false, draft: null, problems: [], suppliers: await readPendingSuppliers(requestId) }, { headers: NO_STORE });
    }
    if (create) await (access.stepOpen ? runSapExecutors(requestId, 'retry') : createLegalizationDraft(requestId, 'retry'));
    return NextResponse.json({ applies: true, canCreate: access.canCreate, ...(await readDraftView(requestId)) }, { headers: NO_STORE });
  } catch (error) {
    console.error('Legalizations: draft error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const GET = (request: NextRequest) => handle(Number(request.nextUrl.searchParams.get('requestId')), false);

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { requestId?: unknown } | null;
  return handle(Number(body?.requestId), true);
}
