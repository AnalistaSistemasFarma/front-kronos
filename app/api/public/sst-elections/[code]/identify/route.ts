import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { createBallotToken, createNominationToken } from '@/lib/sst-elections/ballotToken';
import { ElectionsUnavailableError, findNominationOf, findVoter, getElectionByCode } from '@/lib/sst-elections/db';
import { isVotingOpen } from '@/lib/sst-elections/input';
import { NO_STORE, PUBLIC_CODE_RE, PUBLIC_RULES, clientIp, limited, recordFailure, tooManyFailures } from '@/lib/sst-elections/publicApi';
import { nameMatches, nameWords, normalizeDocument } from '@/lib/sst-elections/voters';

// api-auth-audit: public SST committee voting and nominations (/elecciones/<code>): the worker identifies with document number + full name against the list SST loaded; returns a short-lived signed permission (to vote, or to nominate while nominations are open); same answer for unknown document or wrong name, failed attempts limited per document, flood ceiling per IP

export const dynamic = 'force-dynamic';

const NOT_FOUND =
  'Los datos no coinciden con el listado de votantes habilitados. Revise su cédula y escriba su nombre y apellido como aparecen en la empresa.';

/** POST { document, fullName } → { token, firstName, purpose: 'vote' | 'nominate' } */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!PUBLIC_CODE_RE.test(code)) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
  const rate = limited(`sst-identify:${clientIp(req)}`, PUBLIC_RULES.identifyFlood);
  if (rate) return rate;
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return NextResponse.json({ error: 'La votación no está disponible en este momento.' }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { document?: unknown; fullName?: unknown } | null;
  const document = normalizeDocument(body?.document);
  if (!document) return NextResponse.json({ error: 'Escriba su número de cédula, solo números.' }, { status: 400 });
  if (nameWords(body?.fullName).length < 2) return NextResponse.json({ error: 'Escriba su nombre y su apellido.' }, { status: 400 });

  try {
    return await withMssqlPool(async (pool) => {
      const e = await getElectionByCode(pool, code);
      if (!e) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
      const nominating = e.status === 'nominations';
      if (!nominating && !isVotingOpen(e)) {
        return NextResponse.json({ error: e.status === 'closed' ? 'La votación ya cerró.' : 'La votación no está abierta en este momento.' }, { status: 409 });
      }
      const failureKey = `${e.id}:${document}`;
      if (tooManyFailures(failureKey, PUBLIC_RULES.documentFailures)) {
        return NextResponse.json({ error: 'Demasiados intentos con esta cédula. Espere 30 minutos o comuníquese con SST.' }, { status: 429 });
      }
      const voter = await findVoter(pool, e.id, document);
      if (!voter || !nameMatches(body?.fullName, voter.fullName)) {
        recordFailure(failureKey);
        return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
      }
      const first = nameWords(voter.fullName)[0] ?? '';
      const firstName = first ? first[0].toUpperCase() + first.slice(1) : '';
      if (nominating) {
        if (await findNominationOf(pool, e.id, voter.id)) {
          return NextResponse.json({ error: 'Esta cédula ya envió su postulación. Cada persona postula una sola vez.', alreadyNominated: true }, { status: 409 });
        }
        return NextResponse.json({ token: createNominationToken(secret, e.id, voter.id), firstName, purpose: 'nominate' }, { headers: NO_STORE });
      }
      if (voter.votedAt) {
        return NextResponse.json({ error: 'Esta cédula ya registró su voto. Solo se puede votar una vez.', alreadyVoted: true }, { status: 409 });
      }
      return NextResponse.json({ token: createBallotToken(secret, e.id, voter.id), firstName, purpose: 'vote' }, { headers: NO_STORE });
    });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
    console.error('SST elections: identification failed:', err);
    return NextResponse.json({ error: 'No se pudo validar su identidad. Intente de nuevo.' }, { status: 500 });
  }
}
