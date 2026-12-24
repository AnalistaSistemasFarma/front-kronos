import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { electionsSession, parseId } from '@/lib/sst-elections/access';
import { candidatePhotoById, deleteCandidate, updateCandidate } from '@/lib/sst-elections/db';
import { parseCandidateFields } from '@/lib/sst-elections/input';
import { parsePhotoDataUrl } from '@/lib/sst-elections/photo';
import { failure, ownedElection } from '@/lib/sst-elections/routeHelpers';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string; candidateId: string }> };

async function ids(params: Ctx['params']) {
  const p = await params;
  return { id: parseId(p.id), cid: parseId(p.candidateId) };
}

/** GET: candidate photo (internal screen). */
export async function GET(_req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const { id, cid } = await ids(params);
  if (!id || !cid) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const photo = await candidatePhotoById(pool, id, cid);
      if (!photo) return new NextResponse(null, { status: 404 });
      return new NextResponse(new Uint8Array(photo.bytes), {
        headers: { 'Content-Type': photo.type, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' },
      });
    });
  } catch (err) {
    return failure(err, 'cargar la foto');
  }
}

/** PATCH { fullName, area?, position?, proposal?, photo? }: photo omitted keeps it, '' removes it. */
export async function PATCH(req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const { id, cid } = await ids(params);
  if (!id || !cid) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  const parsed = parseCandidateFields(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const photo = 'photo' in body ? parsePhotoDataUrl(body.photo) : undefined;
  if (photo && 'error' in photo) return NextResponse.json({ error: photo.error }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const ok = await updateCandidate(pool, id, cid, parsed.value, photo);
      if (!ok) return NextResponse.json({ error: 'Los candidatos solo se cambian mientras la elección está en preparación.' }, { status: 409 });
      return NextResponse.json({ ok: true });
    });
  } catch (err) {
    return failure(err, 'guardar el candidato');
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const { id, cid } = await ids(params);
  if (!id || !cid) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const ok = await deleteCandidate(pool, id, cid);
      if (!ok) return NextResponse.json({ error: 'Los candidatos solo se cambian mientras la elección está en preparación.' }, { status: 409 });
      return NextResponse.json({ ok: true });
    });
  } catch (err) {
    return failure(err, 'quitar el candidato');
  }
}
