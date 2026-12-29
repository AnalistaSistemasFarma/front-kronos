import { NextResponse } from 'next/server';
import { MAX_NOTE_LENGTH, PORTAL_REVIEW_STATES, isReviewState } from '../../../../../lib/portal-publications/constants';
import { saveReview } from '../../../../../lib/portal-publications/db';
import { NO_STORE, portalGuard } from '../../../../../lib/portal-publications/portal-auth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/portal-publications/:id/review — the third party marks a document.
 * Body: { state: 'received' | 'approved' | 'observed', note?, reviewer }. «observed» needs a note.
 * Only for publications of the third party named in the token.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = portalGuard(request, 'publications:review');
  if (!auth.ok) return auth.response;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'No encontrado' }, { status: 404, headers: NO_STORE });

  const body = (await request.json().catch(() => null)) as { state?: unknown; note?: unknown; reviewer?: unknown } | null;
  const state = body?.state;
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  const reviewer = typeof body?.reviewer === 'string' ? body.reviewer.trim().slice(0, 200) : '';
  if (!isReviewState(state) || !PORTAL_REVIEW_STATES.includes(state) || !reviewer || note.length > MAX_NOTE_LENGTH) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400, headers: NO_STORE });
  }
  if (state === 'observed' && !note) {
    return NextResponse.json({ error: 'Escriba la observación' }, { status: 400, headers: NO_STORE });
  }
  try {
    const { company, cardCode } = auth.claims;
    const saved = await saveReview(id, { company, cardCode }, { state, note: note || null, reviewer });
    if (!saved) return NextResponse.json({ error: 'No encontrado' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error('Error saving a portal review:', error);
    return NextResponse.json({ error: 'No disponible' }, { status: 500, headers: NO_STORE });
  }
}
