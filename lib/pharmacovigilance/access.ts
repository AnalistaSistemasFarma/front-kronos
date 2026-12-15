import { prisma } from '../prisma';
import { sql } from '../mssqlPool';

/**
 * Pharmacovigilance requests module (/process/request-general/pharmacovigilance).
 *
 * A request belongs to the module when its process sits in a category marked with
 * category_request.module_key = 'pharmacovigilance' (any company). Those requests carry
 * health data (sensitive personal data), so:
 * - only users with the module subprocess for the request company can see them;
 * - the global admin role does NOT grant access by itself;
 * - the general request views exclude them on the server.
 *
 * Whoever handles the report (process owner or task assignee) keeps access from the
 * e-mail link and the activity screens.
 */
export const PHARMACOVIGILANCE_MODULE_KEY = 'pharmacovigilance';

export const PHARMACOVIGILANCE_URL = '/process/request-general/pharmacovigilance';
export const PHARMACOVIGILANCE_MANAGE_URL = '/process/request-general/pharmacovigilance/manage';

/** The menu row may be stored with or without the leading slash. */
export function urlVariants(url: string): string[] {
  return [url, url.slice(1)];
}

/** Hidden marker subprocess (it grants a permission, it is not a hub card). */
export function isPharmacovigilanceMarkerSubprocess(subprocess: { subprocess_url?: string | null }): boolean {
  const url = (subprocess.subprocess_url ?? '').trim().replace(/^\/?/, '/');
  return url === PHARMACOVIGILANCE_MANAGE_URL;
}

async function companyIdsForUrl(userEmail: string, url: string): Promise<number[]> {
  const email = userEmail?.trim();
  if (!email) return [];

  const rows = await prisma.subprocessUserCompany.findMany({
    where: {
      companyUser: { user: { email } },
      subprocess: { subprocess_url: { in: urlVariants(url) } },
    },
    select: { companyUser: { select: { id_company: true } } },
  });

  const ids = rows
    .map((row) => Number(row.companyUser?.id_company))
    .filter((id) => Number.isInteger(id) && id > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** Companies where the user can see pharmacovigilance requests. Empty = no access. */
export function getPharmacovigilanceCompanyIds(userEmail: string): Promise<number[]> {
  return companyIdsForUrl(userEmail, PHARMACOVIGILANCE_URL);
}

/** Companies where the user can also export (needs both subprocesses). */
export async function getPharmacovigilanceManageCompanyIds(userEmail: string): Promise<number[]> {
  const [view, manage] = await Promise.all([
    getPharmacovigilanceCompanyIds(userEmail),
    companyIdsForUrl(userEmail, PHARMACOVIGILANCE_MANAGE_URL),
  ]);
  return manage.filter((id) => view.includes(id));
}

const SQL_COLUMN = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;

function assertColumn(column: string): void {
  if (!SQL_COLUMN.test(column)) throw new Error('Invalid SQL column for the pharmacovigilance filter');
}

/**
 * SQL fragment that drops pharmacovigilance requests from a query. Receives the column
 * that holds the category id (for example "cr.id" or "pc.id_category_request").
 * The module key is a constant, so it is inlined.
 */
export function excludePharmacovigilanceSql(categoryIdColumn: string): string {
  assertColumn(categoryIdColumn);
  return ` AND NOT EXISTS (SELECT 1 FROM category_request pvx WHERE pvx.id = ${categoryIdColumn} AND pvx.module_key = '${PHARMACOVIGILANCE_MODULE_KEY}')`;
}

/** SQL fragment that keeps only pharmacovigilance requests (same column rule). */
export function onlyPharmacovigilanceSql(categoryIdColumn: string): string {
  assertColumn(categoryIdColumn);
  return ` AND EXISTS (SELECT 1 FROM category_request pvx WHERE pvx.id = ${categoryIdColumn} AND pvx.module_key = '${PHARMACOVIGILANCE_MODULE_KEY}')`;
}

/**
 * Same filter keyed by request id, for queries that do not join the category.
 * Drops the request when ANY of its processes is in a pharmacovigilance category.
 */
export function excludePharmacovigilanceRequestSql(requestIdColumn: string): string {
  assertColumn(requestIdColumn);
  return ` AND NOT EXISTS (
    SELECT 1 FROM process_category_request_general pvp
    INNER JOIN process_category pvc ON pvc.id = pvp.id_process_category
    INNER JOIN category_request pvx ON pvx.id = pvc.id_category_request
    WHERE pvp.id_request_general = ${requestIdColumn} AND pvx.module_key = '${PHARMACOVIGILANCE_MODULE_KEY}')`;
}

/**
 * SQL fragment that limits a query to the given companies (@pvCompany0, @pvCompany1, ...).
 * Never call it with an empty list: the route must answer 403 before reaching the database.
 */
export function pharmacovigilanceCompanySql(column: string, companyIds: number[]): string {
  if (companyIds.length === 0) throw new Error('pharmacovigilanceCompanySql requires at least one company');
  assertColumn(column);
  const params = companyIds.map((_, i) => `@pvCompany${i}`).join(', ');
  return ` AND ${column} IN (${params})`;
}

type SqlRequestLike = { input: (name: string, type: unknown, value: unknown) => unknown };

export function bindPharmacovigilanceCompanies(request: SqlRequestLike, companyIds: number[]): void {
  companyIds.forEach((id, i) => {
    request.input(`pvCompany${i}`, sql.Int, id);
  });
}

export type PoolLike = {
  request: () => {
    input: (name: string, type: unknown, value: unknown) => unknown;
    query: (text: string) => Promise<{ recordset: Record<string, unknown>[] }>;
  };
};

/**
 * Company of a pharmacovigilance request, or null when the request is not part of
 * the module (or does not exist).
 */
export async function pharmacovigilanceRequestCompany(pool: PoolLike, requestId: number): Promise<number | null> {
  if (!Number.isInteger(requestId) || requestId <= 0) return null;
  const request = pool.request();
  request.input('pvRequestId', sql.Int, requestId);
  const result = await request.query(`
    SELECT TOP 1 rg.id_company
    FROM requests_general rg
    INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
    INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
    INNER JOIN category_request cr ON cr.id = pc.id_category_request
    WHERE rg.id = @pvRequestId AND cr.module_key = '${PHARMACOVIGILANCE_MODULE_KEY}'
  `);
  const company = Number(result.recordset[0]?.id_company);
  return Number.isInteger(company) && company > 0 ? company : null;
}

/**
 * True when the user handles the request: owner of its process or assignee of one of
 * its tasks.
 */
export async function isRequestHandler(pool: PoolLike, userEmail: string, requestId: number): Promise<boolean> {
  const email = userEmail?.trim();
  if (!email) return false;
  const request = pool.request();
  request.input('pvRequestId', sql.Int, requestId);
  request.input('pvEmail', sql.NVarChar(255), email);
  const result = await request.query(`
    SELECT TOP 1 1 AS ok
    FROM [user] u
    WHERE u.email = @pvEmail AND (
      EXISTS (
        SELECT 1 FROM process_category_request_general pcrg
        INNER JOIN user_process_category_request_general up ON up.id_process_category = pcrg.id_process_category
        WHERE pcrg.id_request_general = @pvRequestId AND up.id_user = u.id
      )
      OR EXISTS (
        SELECT 1 FROM task_request_general trg
        WHERE trg.id_request_general = @pvRequestId AND trg.id_assigned = u.id
      )
      OR EXISTS (
        SELECT 1 FROM task_request_general trg
        INNER JOIN user_task_request_general ut ON ut.id_task = trg.id_task
        WHERE trg.id_request_general = @pvRequestId AND ut.id_user = u.id
      )
    )
  `);
  return result.recordset.length > 0;
}

/**
 * Gate for the general request screens: true when the user may open the request there.
 * Requests outside the module are not affected. Pharmacovigilance requests need the
 * module subprocess for their company, or the user must handle the request.
 */
export async function canOpenRequestOutsideModule(pool: PoolLike, userEmail: string, requestId: number): Promise<boolean> {
  const company = await pharmacovigilanceRequestCompany(pool, requestId);
  if (company === null) return true;
  const allowed = await getPharmacovigilanceCompanyIds(userEmail);
  if (allowed.includes(company)) return true;
  return isRequestHandler(pool, userEmail, requestId);
}
