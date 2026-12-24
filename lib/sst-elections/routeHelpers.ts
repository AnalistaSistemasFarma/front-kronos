import { NextResponse } from 'next/server';
import type sqlTypes from 'mssql';
import { ElectionsUnavailableError, getElection, type ElectionRow } from './db';
import type { ElectionsSession } from './access';

/** The election when it exists and belongs to a company the person manages; otherwise the error response. */
export async function ownedElection(pool: sqlTypes.ConnectionPool, s: ElectionsSession, id: number): Promise<ElectionRow | NextResponse> {
  const e = await getElection(pool, id);
  if (!e) return NextResponse.json({ error: 'Elección no encontrada' }, { status: 404 });
  if (!s.companyIds.includes(e.companyId)) return NextResponse.json({ error: 'No administra elecciones de esa empresa.' }, { status: 403 });
  return e;
}

export function failure(err: unknown, what: string): NextResponse {
  if (err instanceof ElectionsUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
  console.error(`SST elections: ${what}:`, err);
  return NextResponse.json({ error: `No se pudo ${what}.` }, { status: 500 });
}
