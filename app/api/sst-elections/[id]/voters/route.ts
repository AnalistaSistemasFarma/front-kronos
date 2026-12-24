import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { electionsSession, parseId } from '@/lib/sst-elections/access';
import { addVoters, clearVoters, listVoters } from '@/lib/sst-elections/db';
import { failure, ownedElection } from '@/lib/sst-elections/routeHelpers';
import { parseVoterRows } from '@/lib/sst-elections/voters';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** GET ?q=&filter=all|voted|pending&page=: enabled voters and who already voted (never what). */
export async function GET(req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const url = new URL(req.url);
  const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const f = url.searchParams.get('filter');
  const filter = f === 'voted' || f === 'pending' ? f : 'all';
  const page = Math.max(1, Math.min(10_000, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1));
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const r = await listVoters(pool, id, { search, filter, page, pageSize: 50 });
      return NextResponse.json({ ...r, page, pageSize: 50 });
    });
  } catch (err) {
    return failure(err, 'cargar los votantes');
  }
}

/** POST { text }: rows pasted from Excel (cédula, nombre completo, correo, área). Repeated documents are skipped. */
export async function POST(req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  if (!body || typeof body.text !== 'string' || body.text.length > 1_500_000) {
    return NextResponse.json({ error: 'Pegue el listado de votantes.' }, { status: 400 });
  }
  const parsed = parseVoterRows(body.text);
  if (parsed.rows.length === 0) return NextResponse.json({ error: 'No se encontró ningún votante válido.', errors: parsed.errors.slice(0, 50) }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      const r = await addVoters(pool, id, parsed.rows);
      if (!r) return NextResponse.json({ error: 'Una elección cerrada ya no recibe votantes.' }, { status: 409 });
      return NextResponse.json({ ...r, errors: parsed.errors.slice(0, 50) });
    });
  } catch (err) {
    return failure(err, 'cargar los votantes');
  }
}

/** DELETE: empties the list (only while being prepared). */
export async function DELETE(_req: Request, { params }: Ctx) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  try {
    return await withMssqlPool(async (pool) => {
      const e = await ownedElection(pool, s, id);
      if (e instanceof NextResponse) return e;
      if (e.status !== 'draft') return NextResponse.json({ error: 'El listado solo se vacía mientras la elección está en preparación.' }, { status: 409 });
      const removed = await clearVoters(pool, id);
      return NextResponse.json({ removed });
    });
  } catch (err) {
    return failure(err, 'vaciar el listado');
  }
}
