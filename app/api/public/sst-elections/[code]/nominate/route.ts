import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { verifyNominationToken } from '@/lib/sst-elections/ballotToken';
import { ElectionsUnavailableError, createNomination, getElectionByCode } from '@/lib/sst-elections/db';
import { parseNominationFields } from '@/lib/sst-elections/nominations';
import { NO_STORE, PUBLIC_CODE_RE, PUBLIC_RULES, limited } from '@/lib/sst-elections/publicApi';

// api-auth-audit: public SST committee nominations (/elecciones/<code>, nominations stage): stores one nomination (themselves or a colleague by name and area) with the signed permission the identify route returns; one per enabled worker (unique key), SST reviews them before they become candidates, rate limit per voter (never per IP: a whole plant shares one)

export const dynamic = 'force-dynamic';

/** POST { token, kind: 'self' | 'other', nomineeName?, nomineeArea?, email? } → { nomineeName, createdAt } */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!PUBLIC_CODE_RE.test(code)) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return NextResponse.json({ error: 'Las postulaciones no están disponibles en este momento.' }, { status: 503 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  const parsed = parseNominationFields(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    return await withMssqlPool(async (pool) => {
      const e = await getElectionByCode(pool, code);
      if (!e) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
      const permit = verifyNominationToken(secret, body.token, e.id);
      if (!permit) return NextResponse.json({ error: 'Su sesión venció. Vuelva a identificarse.', expired: true }, { status: 403 });
      const rate = limited(`sst-nominate:${e.id}:${permit.voterId}`, PUBLIC_RULES.nominatePerVoter);
      if (rate) return rate;
      const r = await createNomination(pool, e.id, permit.voterId, parsed.value);
      if (!r.ok) {
        const msg = r.reason === 'already' ? 'Esta cédula ya envió su postulación. Cada persona postula una sola vez.' : 'Las postulaciones ya cerraron.';
        return NextResponse.json({ error: msg, reason: r.reason }, { status: 409 });
      }
      return NextResponse.json({ nomineeName: r.nomineeName, createdAt: r.createdAt }, { status: 201, headers: NO_STORE });
    });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
    console.error('SST elections: nomination failed:', err instanceof Error ? err.message : 'error');
    return NextResponse.json({ error: 'No se pudo registrar la postulación. Intente de nuevo.' }, { status: 500 });
  }
}
