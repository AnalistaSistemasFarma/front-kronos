import { NextResponse } from 'next/server';
import { sql, withMssqlPool } from '@/lib/mssqlPool';
import { electionsSession } from '@/lib/sst-elections/access';
import { ElectionsUnavailableError, createElection, listElections } from '@/lib/sst-elections/db';
import { parseElectionFields } from '@/lib/sst-elections/input';

export const dynamic = 'force-dynamic';

/** GET: elections of the companies the person manages, plus those companies (for «Nueva elección»). */
export async function GET() {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  try {
    const data = await withMssqlPool(async (pool) => {
      const [elections, companies] = await Promise.all([
        listElections(pool, s.companyIds),
        pool
          .request()
          .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(s.companyIds))
          .query<{ id_company: number; company: string }>(`
            SELECT id_company, LTRIM(RTRIM(company)) AS company FROM company
            WHERE id_company IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids)) ORDER BY company`),
      ]);
      return { elections, companies: companies.recordset.map((c) => ({ id: c.id_company, name: c.company })) };
    });
    return NextResponse.json({ available: true, ...data });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return NextResponse.json({ available: false, elections: [], companies: [] });
    console.error('Error listing SST elections:', err);
    return NextResponse.json({ error: 'No se pudieron cargar las elecciones.' }, { status: 500 });
  }
}

/** POST: new election (starts «En preparación»). */
export async function POST(req: Request) {
  const s = await electionsSession();
  if (s instanceof NextResponse) return s;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });
  const companyId = Number(body.companyId);
  if (!s.companyIds.includes(companyId)) return NextResponse.json({ error: 'No administra elecciones de esa empresa.' }, { status: 403 });
  const parsed = parseElectionFields(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const id = await withMssqlPool((pool) => createElection(pool, { companyId, ...parsed.value }, s.userId));
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('Error creating an SST election:', err);
    return NextResponse.json({ error: 'No se pudo crear la elección.' }, { status: 500 });
  }
}
