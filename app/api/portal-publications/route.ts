import { NextResponse } from 'next/server';
import { listTargetPublications } from '../../../lib/portal-publications/db';
import { NO_STORE, portalGuard } from '../../../lib/portal-publications/portal-auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/portal-publications — documents published to the third party named INSIDE the
 * portal token (company + CardCode). Server to server; no SynerLink session.
 */
export async function GET(request: Request) {
  const auth = portalGuard(request, 'publications:read');
  if (!auth.ok) return auth.response;
  try {
    const { company, cardCode } = auth.claims;
    const items = await listTargetPublications({ company, cardCode });
    return NextResponse.json(
      {
        items: items.map((p) => ({
          id: p.id,
          contract: p.contract,
          lot: p.lot,
          fileName: p.fileName,
          publishedAt: p.publishedAt,
          publishedBy: p.publishedByName ?? 'GSS',
          reviewState: p.reviewState,
          reviewNote: p.reviewNote,
          reviewedBy: p.reviewedBy,
          reviewedAt: p.reviewedAt,
        })),
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    console.error('Error listing portal publications:', error);
    return NextResponse.json({ error: 'No disponible' }, { status: 500, headers: NO_STORE });
  }
}
