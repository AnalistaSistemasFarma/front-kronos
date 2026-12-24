import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { electionsSession, parseId } from '@/lib/sst-elections/access';
import { changeStatus, countBallots, deleteDraftElection, getElection, listCandidates, updateElection } from '@/lib/sst-elections/db';
import { parseElectionFields } from '@/lib/sst-elections/input';
import { failure, ownedElection } from '@/lib/sst-elections/routeHelpers';
import { tally } from '@/lib/sst-elections/tally';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** GET: election, candidates, participation and, once closed, the count. */
export async function GET(_req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const candidates = await listCandidates(pool, id);
      let results = null;
      // The count is shown only after closing: nobody sees partial results while people vote.
      if (e.status === 'closed') {
        const counts = await countBallots(pool, id);
        results = tally(
          candidates.map((c) => ({ id: c.id, fullName: c.fullName, votes: counts.byCandidate.get(c.id) ?? 0 })),
          counts.blank,
          e.voters,
          e.seats
        );
      }
      return NextResponse.json({ election: e, candidates, results });
    });
  } catch (err) {
    return failure(err, 'cargar la elección');
  }
}

/** PATCH: { action: 'nominations' | 'open' | 'close' } or the election fields. */
export async function PATCH(req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      if (body.action === 'nominations' || body.action === 'open' || body.action === 'close') {
        const ok = await changeStatus(pool, id, body.action === 'close' ? 'closed' : body.action);
        if (!ok) {
          const msg =
            body.action === 'nominations'
              ? 'Para abrir las postulaciones la elección debe estar en preparación y con el listado de votantes cargado.'
              : body.action === 'open'
                ? 'Para abrir la votación la elección debe estar en preparación o en postulaciones, con candidatos y votantes cargados.'
                : 'Solo se puede cerrar una votación abierta.';
          return NextResponse.json({ error: msg }, { status: 409 });
        }
        return NextResponse.json({ election: await getElection(pool, id) });
      }
      const parsed = parseElectionFields(body);
      if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
      const ok = await updateElection(pool, id, parsed.value);
      if (!ok) return NextResponse.json({ error: 'Una elección cerrada ya no se puede modificar.' }, { status: 409 });
      return NextResponse.json({ election: await getElection(pool, id) });
    });
  } catch (err) {
    return failure(err, 'guardar la elección');
  }
}

/** DELETE: only an election still being prepared. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const ok = await deleteDraftElection(pool, id);
      if (!ok) return NextResponse.json({ error: 'Solo se puede eliminar una elección en preparación.' }, { status: 409 });
      return NextResponse.json({ ok: true });
    });
  } catch (err) {
    return failure(err, 'eliminar la elección');
  }
}
