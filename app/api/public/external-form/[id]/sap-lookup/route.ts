import { NextResponse } from 'next/server';
import { cleanItemCode, cleanQuery, proxyClientIp, type LookupKind } from '../../../../../../lib/pharmacovigilance/sapLookups';
import { LookupError, checkLookupRate, lookup } from '../../../../../../lib/pharmacovigilance/sapLookupsServer';

// api-auth-audit: public pharmacovigilance form (/formulario-externo) for people without an account; read-only SAP lookups (product, lots, institution name and city) of the process company, only for external pharmacovigilance processes, min 3 chars, max 10 results, no prices/stock/card codes/tax ids/phones, rate limit per proxy IP and a global cap

const KINDS: LookupKind[] = ['item', 'batch', 'institution'];

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const idProcess = Number.parseInt(id, 10);
  if (!idProcess || Number.isNaN(idProcess)) {
    return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  }

  const url = new URL(req.url);
  const kind = url.searchParams.get('kind') as LookupKind | null;
  if (!kind || !KINDS.includes(kind)) {
    return NextResponse.json({ error: 'Búsqueda no válida' }, { status: 400 });
  }
  const term = kind === 'batch' ? cleanItemCode(url.searchParams.get('itemCode')) : cleanQuery(url.searchParams.get('q'));
  if (!term) return NextResponse.json({ results: [] });

  const rate = checkLookupRate(proxyClientIp(req.headers.get('x-forwarded-for')));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Demasiadas búsquedas. Espere un momento.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
    );
  }

  try {
    const results = await lookup(idProcess, kind, term);
    return NextResponse.json({ results }, { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch (e) {
    if (e instanceof LookupError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('pharmacovigilance sap-lookup failed:', (e as Error).message);
    // The form keeps working as free text when SAP does not answer.
    return NextResponse.json({ error: 'La búsqueda en SAP no está disponible.' }, { status: 503 });
  }
}
