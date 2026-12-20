import { prisma } from '../prisma';
import { sql } from '../mssqlPool';
import {
  PHARMACOVIGILANCE_MODULE_KEY,
  VIGILANCE_MODULE_KEYS,
  VIGILANCE_PROGRAMS,
  isVigilanceModuleKey,
  urlVariants,
  type VigilanceProgram,
} from './constants';

/**
 * Vigilance requests modules: pharmacovigilance (/process/request-general/pharmacovigilance)
 * and technovigilance (/process/request-general/technovigilance).
 *
 * A request belongs to a module when its process sits in a category marked with
 * category_request.module_key = 'pharmacovigilance' or 'technovigilance' (any company).
 * Those requests carry health data (sensitive personal data), so:
 * - only users with the subprocess OF THAT PROGRAM for the request company can see them;
 * - the global admin role does NOT grant access by itself;
 * - the general request views exclude them on the server.
 *
 * Whoever handles the report (process owner or task assignee) keeps access from the
 * e-mail link and the activity screens.
 */
export {
  PHARMACOVIGILANCE_MANAGE_URL,
  PHARMACOVIGILANCE_MODULE_KEY,
  PHARMACOVIGILANCE_URL,
  TECHNOVIGILANCE_MODULE_KEY,
  VIGILANCE_PROGRAMS,
  isPharmacovigilanceMarkerSubprocess,
  urlVariants,
} from './constants';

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

/** Companies where the user can see the requests of a program. Empty = no access. */
export function getPharmacovigilanceCompanyIds(userEmail: string, program: VigilanceProgram = PHARMACOVIGILANCE_MODULE_KEY): Promise<number[]> {
  return companyIdsForUrl(userEmail, VIGILANCE_PROGRAMS[program].url);
}

/** Companies where the user can also manage a program (needs both subprocesses). */
export async function getPharmacovigilanceManageCompanyIds(
  userEmail: string,
  program: VigilanceProgram = PHARMACOVIGILANCE_MODULE_KEY
): Promise<number[]> {
  const [view, manage] = await Promise.all([
    getPharmacovigilanceCompanyIds(userEmail, program),
    companyIdsForUrl(userEmail, VIGILANCE_PROGRAMS[program].manageUrl),
  ]);
  return manage.filter((id) => view.includes(id));
}

/** Union over both programs (routes that serve either module). */
export async function getAnyVigilanceCompanyIds(userEmail: string, level: 'view' | 'manage' = 'view'): Promise<number[]> {
  const lists = await Promise.all(
    VIGILANCE_MODULE_KEYS.map((p) => (level === 'manage' ? getPharmacovigilanceManageCompanyIds(userEmail, p) : getPharmacovigilanceCompanyIds(userEmail, p)))
  );
  return [...new Set(lists.flat())].sort((a, b) => a - b);
}

const SQL_NAME = /^[A-Za-z_]\w*$/;

/** Accepts "column" or "alias.column" only: the value is inlined in SQL. */
function assertColumn(column: string): void {
  const parts = column.split('.');
  if (parts.length > 2 || !parts.every((p) => SQL_NAME.test(p))) {
    throw new Error('Invalid SQL column for the pharmacovigilance filter');
  }
}

/** Constant list of module keys for SQL (keys are code constants, never user input). */
const KEYS_SQL = VIGILANCE_MODULE_KEYS.map((k) => `'${k}'`).join(', ');

/**
 * SQL fragment that drops vigilance requests (both programs) from a query. Receives the
 * column that holds the category id (for example "cr.id" or "pc.id_category_request").
 */
export function excludePharmacovigilanceSql(categoryIdColumn: string): string {
  assertColumn(categoryIdColumn);
  return ` AND NOT EXISTS (SELECT 1 FROM category_request pvx WHERE pvx.id = ${categoryIdColumn} AND pvx.module_key IN (${KEYS_SQL}))`;
}

/** SQL fragment that keeps only the requests of one program (same column rule). */
export function onlyPharmacovigilanceSql(categoryIdColumn: string, program: VigilanceProgram = PHARMACOVIGILANCE_MODULE_KEY): string {
  assertColumn(categoryIdColumn);
  if (!isVigilanceModuleKey(program)) throw new Error('Unknown vigilance program');
  return ` AND EXISTS (SELECT 1 FROM category_request pvx WHERE pvx.id = ${categoryIdColumn} AND pvx.module_key = '${program}')`;
}

/**
 * Same exclusion keyed by request id, for queries that do not join the category.
 * Drops the request when ANY of its processes is in a vigilance category.
 */
export function excludePharmacovigilanceRequestSql(requestIdColumn: string): string {
  assertColumn(requestIdColumn);
  return ` AND NOT EXISTS (
    SELECT 1 FROM process_category_request_general pvp
    INNER JOIN process_category pvc ON pvc.id = pvp.id_process_category
    INNER JOIN category_request pvx ON pvx.id = pvc.id_category_request
    WHERE pvp.id_request_general = ${requestIdColumn} AND pvx.module_key IN (${KEYS_SQL}))`;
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

export type VigilanceRequest = { companyId: number; program: VigilanceProgram };

/**
 * Company and program of a vigilance request, or null when the request is not part of
 * either module (or does not exist).
 */
export async function vigilanceRequestOf(pool: PoolLike, requestId: number): Promise<VigilanceRequest | null> {
  if (!Number.isInteger(requestId) || requestId <= 0) return null;
  const request = pool.request();
  request.input('pvRequestId', sql.Int, requestId);
  const result = await request.query(`
    SELECT TOP 1 rg.id_company, cr.module_key
    FROM requests_general rg
    INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
    INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
    INNER JOIN category_request cr ON cr.id = pc.id_category_request
    WHERE rg.id = @pvRequestId AND cr.module_key IN (${KEYS_SQL})
  `);
  const row = result.recordset[0];
  const company = Number(row?.id_company);
  if (!Number.isInteger(company) || company <= 0 || !isVigilanceModuleKey(row?.module_key)) return null;
  return { companyId: company, program: row.module_key };
}

/** Company of a vigilance request (either program), or null. */
export async function pharmacovigilanceRequestCompany(pool: PoolLike, requestId: number): Promise<number | null> {
  return (await vigilanceRequestOf(pool, requestId))?.companyId ?? null;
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
 * Requests outside the modules are not affected. Vigilance requests need the subprocess of
 * their program for their company, or the user must handle the request.
 */
export async function canOpenRequestOutsideModule(pool: PoolLike, userEmail: string, requestId: number): Promise<boolean> {
  const info = await vigilanceRequestOf(pool, requestId);
  if (info === null) return true;
  const allowed = await getPharmacovigilanceCompanyIds(userEmail, info.program);
  if (allowed.includes(info.companyId)) return true;
  return isRequestHandler(pool, userEmail, requestId);
}
