/**
 * NEXO GSS — read the columns of a view to pick fields in the panel (2026-11-30), SERVER only.
 *
 * GET {SAP_API_URL}/admin/vistas/{Vista}/campos with a new EdDSA JWT per call (single use,
 * 60 s, scope «views:inspect», company claim). Same as portal-terceros.ts: no cache, no
 * redirects, 10 s at most and generic statuses (technical detail only goes to the log).
 */
import 'server-only';
import { privateKey } from '../api-permissions/jws';
import { signSapApiToken } from '../api-permissions/portal-terceros';
import { resolveSapApiConfig } from '../api-permissions/subject-rules';
import { hostOf, parseServers } from '../api-sap-status/servers';
import {
  REPORT_COMPANY_KEYS,
  isReportCompany,
  isReportViewName,
  mergeServerCatalogs,
  parseServerCatalogResponse,
  parseViewColumnsResponse,
  type ReportViewColumn,
  type ServerCatalog,
} from './rules';

const TIMEOUT_MS = 10_000;
/** The list screen waits for this call: shorter, so a slow Nexo GSS does not hold the page. */
const CATALOG_TIMEOUT_MS = 5_000;
export const VIEWS_INSPECT_SCOPE = 'views:inspect';

export type InspectResult =
  | { status: 'ok'; columns: ReportViewColumn[] }
  /** The view does not exist in that company (or, through the Service Layer, it has no rows). */
  | { status: 'not_found' }
  | { status: 'invalid' }
  | { status: 'not_configured' }
  /** Nexo GSS rejected the token (401). */
  | { status: 'unauthorized' }
  /** SAP did not answer (502/504) or Nexo GSS is not available. */
  | { status: 'error' };

export async function inspectViewColumns(view: string, company: string): Promise<InspectResult> {
  if (!isReportViewName(view) || !isReportCompany(company)) return { status: 'invalid' };
  const config = resolveSapApiConfig(process.env);
  if (!config.ok) return { status: 'not_configured' };
  try {
    privateKey(config.privateKeyPem);
  } catch {
    console.error('[nexo-gss] SAP_API_SYNERLINK_PRIVATE_KEY no es una llave privada válida');
    return { status: 'not_configured' };
  }
  try {
    const res = await fetch(`${config.baseUrl}/admin/vistas/${encodeURIComponent(view)}/campos`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${signSapApiToken(config, company, VIEWS_INSPECT_SCOPE)}`, Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return { status: 'not_found' };
    if (res.status === 400) return { status: 'invalid' };
    if (!res.ok) {
      // 401 = Nexo GSS does not recognize the SynerLink key (SYNERLINK_JWT_PUBLIC_KEY) or rejects the scope.
      console.error(`[nexo-gss] Columnas de vista: Nexo GSS respondió ${res.status} (${company})`);
      return res.status === 401 ? { status: 'unauthorized' } : { status: 'error' };
    }
    const columns = parseViewColumnsResponse(await res.json().catch(() => null));
    if (!columns) {
      console.error('[nexo-gss] Columnas de vista: respuesta con forma inesperada');
      return { status: 'error' };
    }
    return { status: 'ok', columns };
  } catch (error) {
    console.error('[nexo-gss] Nexo GSS no disponible:', error instanceof Error ? error.name : 'error');
    return { status: 'error' };
  }
}

export type ServerCatalogStatus =
  /** This Nexo GSS version does not have GET /admin/catalogo yet (404). */
  | 'unsupported'
  | 'unauthorized'
  | 'error';

export type ServerCatalogsResult =
  | { status: 'not_configured' }
  | {
      status: 'ok';
      /** Merged catalog of every server that answered; each item says on which servers it is. */
      catalog: ServerCatalog;
      /** Servers that could not be read, with why. */
      problems: { server: string; status: ServerCatalogStatus }[];
    };

type OneServer = { status: 'ok'; catalog: ServerCatalog } | { status: ServerCatalogStatus };

async function fetchCatalogFrom(config: { privateKeyPem: string; issuer: string; audience: string }, baseUrl: string): Promise<OneServer> {
  try {
    const res = await fetch(`${baseUrl}/admin/catalogo`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${signSapApiToken(config, REPORT_COMPANY_KEYS[0], VIEWS_INSPECT_SCOPE)}`, Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    });
    if (res.status === 404) return { status: 'unsupported' };
    if (!res.ok) {
      console.error(`[nexo-gss] Catálogo del servidor: ${hostOf(baseUrl)} respondió ${res.status}`);
      return res.status === 401 ? { status: 'unauthorized' } : { status: 'error' };
    }
    const catalog = parseServerCatalogResponse(await res.json().catch(() => null));
    if (!catalog) {
      console.error(`[nexo-gss] Catálogo del servidor: respuesta con forma inesperada (${hostOf(baseUrl)})`);
      return { status: 'error' };
    }
    return { status: 'ok', catalog };
  } catch (error) {
    console.error(`[nexo-gss] Nexo GSS no disponible (${hostOf(baseUrl)}):`, error instanceof Error ? error.name : 'error');
    return { status: 'error' };
  }
}

/**
 * GET {server}/admin/catalogo on EVERY Nexo GSS server (SAP_API_URL plus SAP_API_SERVERS, in
 * parallel): views from each code catalog and report users from each .env, which SynerLink does
 * not manage. Each server can have different .env users (e.g. Power Automate only on the mirror
 * server), so all of them are asked. Same token rules as inspectViewColumns; the company claim is
 * required by the token but Nexo GSS returns every company.
 */
export async function fetchServerCatalogs(): Promise<ServerCatalogsResult> {
  const config = resolveSapApiConfig(process.env);
  if (!config.ok) return { status: 'not_configured' };
  try {
    privateKey(config.privateKeyPem);
  } catch {
    return { status: 'not_configured' };
  }
  const servers = parseServers(process.env.SAP_API_SERVERS, config.baseUrl);
  const results = await Promise.all(servers.map((server) => fetchCatalogFrom(config, server.url)));
  const answered: { server: string; catalog: ServerCatalog }[] = [];
  const problems: { server: string; status: ServerCatalogStatus }[] = [];
  results.forEach((result, i) => {
    if (result.status === 'ok') answered.push({ server: servers[i].label, catalog: result.catalog });
    else problems.push({ server: servers[i].label, status: result.status });
  });
  return { status: 'ok', catalog: mergeServerCatalogs(answered), problems };
}
