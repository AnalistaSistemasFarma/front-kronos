import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { electionsSession, parseId } from '@/lib/sst-elections/access';
import { MAX_CANDIDATES } from '@/lib/sst-elections/constants';
import { addCandidate, reviewNominations } from '@/lib/sst-elections/db';
import { parseCandidateFields } from '@/lib/sst-elections/input';
import { parsePhotoDataUrl } from '@/lib/sst-elections/photo';
import { failure, ownedElection } from '@/lib/sst-elections/routeHelpers';

export const dynamic = 'force-dynamic';

/**
 * POST { fullName, area?, position?, proposal?, photo? (data URL), nominationIds? }: new candidate before the
 * vote opens. nominationIds: the nominations of this person that SST accepts with it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  const parsed = parseCandidateFields(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const photo = parsePhotoDataUrl(body.photo);
  if (photo && 'error' in photo) return NextResponse.json({ error: photo.error }, { status: 400 });
  const nominationIds = Array.isArray(body.nominationIds) ? body.nominationIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5000) : [];
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      if (e.candidates >= MAX_CANDIDATES) return NextResponse.json({ error: `Máximo ${MAX_CANDIDATES} candidatos.` }, { status: 409 });
      const cid = await addCandidate(pool, id, parsed.value, photo);
      if (!cid) return NextResponse.json({ error: 'Los candidatos solo se cambian antes de abrir la votación.' }, { status: 409 });
      if (nominationIds.length > 0) await reviewNominations(pool, id, nominationIds, 'accepted', cid, s.email);
      return NextResponse.json({ id: cid }, { status: 201 });
    });
  } catch (err) {
    return failure(err, 'agregar el candidato');
  }
}
