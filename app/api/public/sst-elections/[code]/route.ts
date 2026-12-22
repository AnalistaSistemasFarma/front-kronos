import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { ElectionsUnavailableError, getElectionByCode, listCandidates } from '@/lib/sst-elections/db';
import { NO_STORE, PUBLIC_CODE_RE, PUBLIC_RULES, clientIp, limited, publicElection } from '@/lib/sst-elections/publicApi';

// api-auth-audit: public SST committee voting page (/elecciones/<code>) for workers without an account; returns only the election data and candidates (no voters, no partial results), by unguessable public code, flood ceiling per IP

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!PUBLIC_CODE_RE.test(code)) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
  const rate = limited(`sst-read:${clientIp(req)}`, PUBLIC_RULES.readFlood);
  if (rate) return rate;
  try {
    return await withMssqlPool(async (pool) => {
      const e = await getElectionByCode(pool, code);
      if (!e) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
      const candidates = await listCandidates(pool, e.id);
      return NextResponse.json(publicElection(e, candidates), { headers: NO_STORE });
    });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
    console.error('SST elections: public election failed:', err);
    return NextResponse.json({ error: 'No se pudo cargar la elección.' }, { status: 500 });
  }
}
