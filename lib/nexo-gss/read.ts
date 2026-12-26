/**
 * NEXO GSS — rows of a published view for «Mis tableros» (catalog origin nexo_view, 2026-12-14),
 * SERVER only.
 *
 * GET {SAP_API_URL}/b1s/v1/view.svc/{Vista}?$select…&$filter… with a new single-use EdDSA token per
 * call (scope «views:read», company claim, `act` = viewer e-mail for the Nexo GSS audit log). No
 * report user and no password. SynerLink already decided who may see the view (data_source_access).
 * All rows in one answer (Prefer odata.maxpagesize=0): Nexo GSS caps it at 50.000 and answers 413
 * instead of a partial list. No cache, no redirects, technical detail only goes to the log.
 */
import 'server-only';
import { privateKey } from '../api-permissions/jws';
import { signSapApiToken } from '../api-permissions/portal-terceros';
import { resolveSapApiConfig } from '../api-permissions/subject-rules';
import { NEXO_VIEW_NAME_PATTERN } from '../data-catalog/nexo-views';
import { SourceUserError } from '../my-dashboards/types';
import { listReportViews } from './db';
import { fetchServerCatalogs, inspectViewColumns } from './inspect';
import { brandText } from '../brand/config';

export const VIEWS_READ_SCOPE = 'views:read';
const READ_TIMEOUT_MS = 60_000;
const ACTOR_PATTERN = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}$/;

function readyConfig() {
  const config = resolveSapApiConfig(process.env);
  if (!config.ok) return null;
  try {
    privateKey(config.privateKeyPem);
  } catch {
    console.error('[nexo-gss] SAP_API_SYNERLINK_PRIVATE_KEY no es una llave privada válida');
    return null;
  }
  return config;
}

/** True when SynerLink can sign tokens for Nexo GSS (SAP_API_URL + SAP_API_SYNERLINK_PRIVATE_KEY). */
export function nexoReadEnabled(): boolean {
  return readyConfig() !== null;
}

export async function readNexoView(
  companyKey: string,
  view: string,
  query: string,
  actor: string | null
): Promise<{ status: 'ok'; rows: Array<Record<string, unknown>> } | { status: 'not_found' }> {
  if (!NEXO_VIEW_NAME_PATTERN.test(view)) throw new SourceUserError('La vista configurada no es válida.', 422);
  const config = readyConfig();
  if (!config) throw new SourceUserError('Nexo GSS no está configurado en este ambiente.', 503);
  const extra = actor && ACTOR_PATTERN.test(actor) ? { act: actor.toLowerCase() } : undefined;
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}/b1s/v1/view.svc/${encodeURIComponent(view)}${query ? `?${query}` : ''}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${signSapApiToken(config, companyKey, VIEWS_READ_SCOPE, extra)}`,
        Accept: 'application/json',
        Prefer: 'odata.maxpagesize=0',
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
  } catch (error) {
    console.error('[nexo-gss] Lectura de vista: Nexo GSS no disponible:', error instanceof Error ? error.name : 'error');
    throw new SourceUserError('Nexo GSS no respondió. Intente de nuevo en unos minutos.', 502);
  }
  if (res.status === 404) return { status: 'not_found' };
  if (!res.ok) {
    console.error(`[nexo-gss] Lectura de ${view} (${companyKey}): Nexo GSS respondió ${res.status}`);
    if (res.status === 413) throw new SourceUserError('La vista tiene demasiadas filas para este periodo: acote las fechas.', 422);
    if (res.status === 401) throw new SourceUserError(brandText('Nexo GSS no aceptó la consulta de SynerLink (revise la llave y que Nexo tenga views:read).'), 502);
    if (res.status === 429) throw new SourceUserError('Nexo GSS está recibiendo demasiadas consultas. Intente en un minuto.', 503);
    throw new SourceUserError('Nexo GSS no pudo leer la vista.', 502);
  }
  const body = (await res.json().catch(() => null)) as { value?: unknown } | null;
  if (!body || !Array.isArray(body.value)) {
    console.error(`[nexo-gss] Lectura de ${view}: respuesta con forma inesperada`);
    throw new SourceUserError('Nexo GSS respondió con una forma inesperada.', 502);
  }
  const rows = (body.value as unknown[])
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && !Array.isArray(r))
    .map(({ id__: _id, ...rest }) => rest);
  return { status: 'ok', rows };
}

// ─── Catalog admin: which views Nexo GSS publishes and their columns ──────────

export interface NexoPublishedView {
  name: string;
  companies: string[];
  /** Fields Nexo GSS lets a reader $select (the published list). */
  fields: string[];
}

let publishedCache: { at: number; value: NexoPublishedView[] } | null = null;
const PUBLISHED_TTL_MS = 5 * 60_000;

/**
 * Views published by Nexo GSS: those of «Vistas y reportes» (active, SynerLink database) plus the
 * code catalog of every server (GET /admin/catalogo). Cached 5 minutes. Code views win on a name clash.
 */
export async function listNexoPublishedViews(): Promise<NexoPublishedView[]> {
  if (publishedCache && Date.now() - publishedCache.at < PUBLISHED_TTL_MS) return publishedCache.value;
  const byName = new Map<string, NexoPublishedView>();
  const [own, server] = await Promise.all([
    listReportViews().catch((error: unknown) => {
      console.warn('[nexo-gss] Vistas de SynerLink no disponibles:', error instanceof Error ? error.message.slice(0, 200) : error);
      return [];
    }),
    fetchServerCatalogs(),
  ]);
  for (const v of own) {
    if (!v.active || !NEXO_VIEW_NAME_PATTERN.test(v.name)) continue;
    const prev = byName.get(v.name);
    if (prev) prev.companies = [...new Set([...prev.companies, v.company])];
    else byName.set(v.name, { name: v.name, companies: [v.company], fields: v.fields });
  }
  if (server.status === 'ok') {
    for (const v of server.catalog.views) {
      if (NEXO_VIEW_NAME_PATTERN.test(v.name)) byName.set(v.name, { name: v.name, companies: v.companies, fields: v.fields });
    }
  }
  const value = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  publishedCache = { at: Date.now(), value };
  return value;
}

/**
 * Columns of a published view: only its published fields, with the SQL type when Nexo GSS can
 * describe them (views:inspect on the first company); otherwise as text.
 */
export async function nexoViewColumns(view: string): Promise<Array<{ name: string; typeName: string }>> {
  const published = (await listNexoPublishedViews()).find((v) => v.name === view);
  if (!published || published.companies.length === 0) return [];
  const types = new Map<string, string>();
  const inspected = await inspectViewColumns(view, published.companies[0]);
  if (inspected.status === 'ok') for (const c of inspected.columns) types.set(c.name.toLowerCase(), c.type || 'nvarchar');
  return published.fields.map((name) => ({ name, typeName: types.get(name.toLowerCase()) ?? 'nvarchar' }));
}
