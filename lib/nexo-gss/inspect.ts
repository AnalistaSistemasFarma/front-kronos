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
import { isReportCompany, isReportViewName, parseViewColumnsResponse, type ReportViewColumn } from './rules';

const TIMEOUT_MS = 10_000;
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
