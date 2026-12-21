import 'server-only';
import { prisma } from '../prisma';
import { getPool, sql } from '../mssqlPool';
import { SapError, sapGet, sapLogin, type SapSession } from '../sap/serviceLayer';
import { SgcRateLimiter } from '../sgc/rateLimit';
import { PHARMACOVIGILANCE_MODULE_KEY, TECHNOVIGILANCE_MODULE_KEY } from './constants';
import {
  batchSearchPath,
  institutionSearchPath,
  itemSearchPath,
  itemUdfsFor,
  mapBatches,
  mapInstitutions,
  mapItems,
  type LookupKind,
} from './sapLookups';

/**
 * Server side of the public form SAP lookups: resolves the company of the external process,
 * reuses one Service Layer session per company (public typing must not log in on every key),
 * caches answers for a few minutes and limits requests per IP.
 */

export class LookupError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

/** Per IP: generous for one person typing, low enough to stop catalog scraping. */
const RATE_RULE = { max: 60, windowMs: 60_000 };
/** All callers together (per Node instance): caps scraping even from many IPs. */
const GLOBAL_RATE_RULE = { max: 600, windowMs: 60_000 };
const limiter = new SgcRateLimiter(5_000);

export function checkLookupRate(ip: string | null, nowMs = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
  const global = limiter.check('pv-lookup:all', GLOBAL_RATE_RULE, nowMs);
  if (!global.allowed) return global;
  return limiter.check(`pv-lookup:${ip ?? 'unknown'}`, RATE_RULE, nowMs);
}

type CompanyRef = { idCompany: number; companyName: string };

/** Company of an EXTERNAL pharmacovigilance process; null when the process is not one. */
async function companyOfProcess(idProcess: number): Promise<CompanyRef | null> {
  const pool = await getPool();
  const r = await pool
    .request()
    .input('id', sql.Int, idProcess)
    .input('mk', sql.NVarChar(50), PHARMACOVIGILANCE_MODULE_KEY)
    .input('mkTv', sql.NVarChar(50), TECHNOVIGILANCE_MODULE_KEY)
    .query(`
    SELECT TOP 1 c.id_company, c.company
    FROM process_category pc
    INNER JOIN category_request cr ON cr.id = pc.id_category_request
    INNER JOIN company_category_request ccr ON ccr.id_category_request = cr.id
    INNER JOIN company c ON c.id_company = ccr.id_company
    WHERE pc.id = @id AND pc.is_external = 1 AND cr.module_key IN (@mk, @mkTv)
    ORDER BY ccr.id_company
  `);
  const row = r.recordset[0];
  return row ? { idCompany: Number(row.id_company), companyName: String(row.company ?? '') } : null;
}

// Only real external processes are cached (a public caller chooses the id), with a size cap.
const companyCache = new Map<number, { value: CompanyRef; until: number }>();
const COMPANY_CACHE_MAX = 200;

async function cachedCompany(idProcess: number): Promise<CompanyRef | null> {
  const now = Date.now();
  const hit = companyCache.get(idProcess);
  if (hit && hit.until > now) return hit.value;
  const value = await companyOfProcess(idProcess);
  if (!value) return null;
  if (companyCache.size >= COMPANY_CACHE_MAX) companyCache.clear();
  companyCache.set(idProcess, { value, until: now + 5 * 60_000 });
  return value;
}

const sessions = new Map<number, SapSession>();

async function sessionFor(idCompany: number, fresh = false): Promise<SapSession> {
  const current = sessions.get(idCompany);
  if (!fresh && current && current.expiresAt - Date.now() > 60_000) return current;
  const ep = await prisma.sap_endpoints.findFirst({
    where: { id_company: idCompany },
    orderBy: [{ is_active: 'desc' }, { id_sap_endpoint: 'asc' }],
  });
  if (!ep?.base_url || !ep.client) throw new LookupError('La búsqueda en SAP no está disponible.', 503);
  const session = await sapLogin({ baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client });
  sessions.set(idCompany, session);
  return session;
}

/** After a network failure SAP is not tried again for a while: the form must not hang on every key. */
const UNREACHABLE_COOLDOWN_MS = 2 * 60_000;
const unreachableUntil = new Map<number, number>();
/** A lookup answers within this time or counts as unreachable (the OS connect timeout is ~30 s). */
const LOOKUP_TIMEOUT_MS = 8_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('SAP lookup timeout')), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function readSap<T>(idCompany: number, path: string): Promise<T> {
  if ((unreachableUntil.get(idCompany) ?? 0) > Date.now()) {
    throw new LookupError('La búsqueda en SAP no está disponible.', 503);
  }
  const attempt = async () => {
    try {
      return await sapGet<T>(await sessionFor(idCompany), path);
    } catch (e) {
      if (e instanceof SapError && e.status === 401) return await sapGet<T>(await sessionFor(idCompany, true), path);
      throw e;
    }
  };
  try {
    return await withTimeout(attempt(), LOOKUP_TIMEOUT_MS);
  } catch (e) {
    // No HTTP answer (timeout, refused, DNS): SAP is unreachable from this server.
    if (!(e instanceof SapError) && !(e instanceof LookupError)) {
      unreachableUntil.set(idCompany, Date.now() + UNREACHABLE_COOLDOWN_MS);
      sessions.delete(idCompany);
    }
    throw e;
  }
}

const resultCache = new Map<string, { value: unknown; until: number }>();
const RESULT_TTL_MS = 5 * 60_000;
const RESULT_CACHE_MAX = 1_000;

export async function lookup(idProcess: number, kind: LookupKind, term: string): Promise<unknown[]> {
  const company = await cachedCompany(idProcess);
  if (!company) throw new LookupError('Formulario no disponible', 404);

  const key = `${company.idCompany}:${kind}:${term.toLowerCase()}`;
  const now = Date.now();
  const hit = resultCache.get(key);
  if (hit && hit.until > now) return hit.value as unknown[];

  let value: unknown[];
  if (kind === 'item') {
    const udfs = itemUdfsFor(company.companyName);
    value = mapItems(await readSap(company.idCompany, itemSearchPath(term, udfs)), udfs);
  } else if (kind === 'batch') {
    value = mapBatches(await readSap(company.idCompany, batchSearchPath(term)));
  } else {
    value = mapInstitutions(await readSap(company.idCompany, institutionSearchPath(term)));
  }

  if (resultCache.size >= RESULT_CACHE_MAX) resultCache.clear();
  resultCache.set(key, { value, until: now + RESULT_TTL_MS });
  return value;
}
