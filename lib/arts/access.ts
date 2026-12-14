import { prisma } from '../prisma';

/**
 * Arts traceability screen (/process/arts/trazability, PR #1416).
 *
 * Access is granted by the subprocess assignment in subprocess_user_company
 * (Administración → Usuarios), per company, exactly like the other modules.
 * The global admin role does not grant access by itself.
 */
export const ARTS_TRACEABILITY_URL = '/process/arts/trazability';

/** The menu row may be stored with or without the leading slash. */
export const ARTS_TRACEABILITY_URL_VARIANTS = [
  ARTS_TRACEABILITY_URL,
  ARTS_TRACEABILITY_URL.slice(1),
];

/**
 * Company ids where the user has the arts traceability subprocess.
 * Empty array = no access.
 */
export async function getArtsTraceabilityCompanyIds(userEmail: string): Promise<number[]> {
  const email = userEmail?.trim();
  if (!email) return [];

  const rows = await prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email } },
      subprocess: { subprocess_url: { in: ARTS_TRACEABILITY_URL_VARIANTS } },
    },
    select: { companyUser: { select: { id_company: true } } },
  });

  const ids = rows
    .map((row) => Number(row.companyUser?.id_company))
    .filter((id) => Number.isInteger(id) && id > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/**
 * SQL fragment that limits a query to the given companies, with one numbered
 * parameter per company (@artsCompany0, @artsCompany1, ...). The caller binds
 * the values with bindCompanyFilter. Never call it with an empty list: the
 * route must answer 403 before reaching the database.
 */
export function companyFilterSql(column: string, companyIds: number[]): string {
  if (companyIds.length === 0) throw new Error('companyFilterSql requires at least one company');
  const params = companyIds.map((_, i) => `@artsCompany${i}`).join(', ');
  return ` AND ${column} IN (${params})`;
}

type SqlRequestLike = { input: (name: string, type: unknown, value: unknown) => unknown };

export function bindCompanyFilter(request: SqlRequestLike, intType: unknown, companyIds: number[]): void {
  companyIds.forEach((id, i) => {
    request.input(`artsCompany${i}`, intType, id);
  });
}
