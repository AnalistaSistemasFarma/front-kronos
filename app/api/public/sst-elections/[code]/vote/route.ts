import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { verifyBallotToken } from '@/lib/sst-elections/ballotToken';
import { ElectionsUnavailableError, castBallot, getElectionByCode } from '@/lib/sst-elections/db';
import { NO_STORE, PUBLIC_CODE_RE, PUBLIC_RULES, limited } from '@/lib/sst-elections/publicApi';
import { normalizeEmail } from '@/lib/sst-elections/voters';

// api-auth-audit: public SST committee voting (/elecciones/<code>): casts one secret ballot with the signed permission the identify route returns; the ballot is stored without any link to the voter, one vote per enabled worker (transaction), rate limit per voter (never per IP: a whole plant shares one)

export const dynamic = 'force-dynamic';

/** POST { token, candidateId (null = blank vote), email? } → { receipt } */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!PUBLIC_CODE_RE.test(code)) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return NextResponse.json({ error: 'La votación no está disponible en este momento.' }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { token?: unknown; candidateId?: unknown; email?: unknown } | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  const candidateId = body.candidateId === null ? null : Number(body.candidateId);
  if (candidateId !== null && (!Number.isInteger(candidateId) || candidateId <= 0)) {
    return NextResponse.json({ error: 'Elija un candidato o el voto en blanco.' }, { status: 400 });
  }
  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const email = normalizeEmail(rawEmail);
  if (rawEmail && !email) return NextResponse.json({ error: 'El correo no es válido.' }, { status: 400 });

  try {
    return await withMssqlPool(async (pool) => {
      const e = await getElectionByCode(pool, code);
      if (!e) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
      const permit = verifyBallotToken(secret, body.token, e.id);
      if (!permit) return NextResponse.json({ error: 'Su sesión de votación venció. Vuelva a identificarse.', expired: true }, { status: 403 });
      const rate = limited(`sst-vote:${e.id}:${permit.voterId}`, PUBLIC_RULES.votePerVoter);
      if (rate) return rate;
      const r = await castBallot(pool, e.id, permit.voterId, candidateId, email);
      if (!r.ok) {
        const msg =
          r.reason === 'already'
            ? 'Esta cédula ya registró su voto. Solo se puede votar una vez.'
            : r.reason === 'candidate'
              ? 'El candidato elegido no es válido. Recargue la página.'
              : 'La votación no está abierta en este momento.';
        return NextResponse.json({ error: msg, reason: r.reason }, { status: 409 });
      }
      return NextResponse.json({ receipt: r.receipt, votedAt: new Date().toISOString() }, { status: 201, headers: NO_STORE });
    });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
    console.error('SST elections: vote failed:', err instanceof Error ? err.message : 'error');
    return NextResponse.json({ error: 'No se pudo registrar el voto. Intente de nuevo.' }, { status: 500 });
  }
}
