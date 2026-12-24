import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { electionsSession, parseId } from '@/lib/sst-elections/access';
import { listNominations, reviewNominations, voterNames } from '@/lib/sst-elections/db';
import { groupNominations } from '@/lib/sst-elections/nominations';
import { failure, ownedElection } from '@/lib/sst-elections/routeHelpers';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** GET: nominations grouped by person (never says who nominated whom). */
export async function GET(_req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const [rows, voters] = await Promise.all([listNominations(pool, id), voterNames(pool, id)]);
      return NextResponse.json({ total: rows.length, groups: groupNominations(rows, voters) });
    });
  } catch (err) {
    return failure(err, 'cargar las postulaciones');
  }
}

/** PATCH { ids, review: 'rejected' | 'pending' }: discard a person or take them back to pending. */
export async function PATCH(req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { ids?: unknown; review?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5000) : [];
  if (ids.length === 0 || (body?.review !== 'rejected' && body?.review !== 'pending')) {
    return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 });
  }
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const changed = await reviewNominations(pool, id, ids, body.review as 'rejected' | 'pending', null, s.email);
      if (changed === 0) return NextResponse.json({ error: 'Las postulaciones solo se revisan antes de abrir la votación.' }, { status: 409 });
      return NextResponse.json({ ok: true, changed });
    });
  } catch (err) {
    return failure(err, 'guardar la revisión');
  }
}
