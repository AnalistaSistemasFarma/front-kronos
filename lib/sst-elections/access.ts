import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { prisma } from '../prisma';
import { SST_ELECTIONS_URL } from './constants';

/**
 * Who manages the elections: people with the subprocess «Elecciones de comités SST» for a company (SST
 * team). Each election belongs to one company; every check is done in the server by company.
 */

export type ElectionsSession = { email: string; userId: string; name: string; companyIds: number[] };

export async function electionCompanyIds(email: string): Promise<number[]> {
  const rows = await prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email } },
      subprocess: { subprocess_url: { in: [SST_ELECTIONS_URL, SST_ELECTIONS_URL.slice(1)] } },
    },
    select: { companyUser: { select: { id_company: true } } },
  });
  const ids = rows.map((r) => Number(r.companyUser?.id_company)).filter((id) => Number.isInteger(id) && id > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** Session with access to the module, or the error response (401 / 403). */
export async function electionsSession(): Promise<ElectionsSession | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const user = await prisma.user.findFirst({ where: { email, isActive: true }, select: { id: true, name: true } });
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const companyIds = await electionCompanyIds(email);
  if (companyIds.length === 0) return NextResponse.json({ error: 'No tiene acceso a las elecciones de comités SST.' }, { status: 403 });
  return { email, userId: user.id, name: user.name?.trim() || email, companyIds };
}

export function parseId(value: string): number | null {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 && String(n) === value ? n : null;
}
