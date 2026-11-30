/**
 * NEXO GSS — leer las columnas de una vista para elegir campos en el panel (2026-11-30), SOLO servidor.
 *
 * GET {SAP_API_URL}/admin/vistas/{Vista}/campos con un JWT EdDSA nuevo por llamada (uso único,
 * 60 s, scope «views:inspect», claim company). Igual que portal-terceros.ts: sin caché, sin seguir
 * redirecciones, 10 s máximo y estados genéricos (el detalle técnico solo va al registro).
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
  /** La vista no existe en esa empresa (o, por Service Layer, no tiene filas). */
  | { status: 'not_found' }
  | { status: 'invalid' }
  | { status: 'not_configured' }
  /** Nexo GSS rechazó el token (401). */
  | { status: 'unauthorized' }
  /** SAP no respondió (502/504) o Nexo GSS no está disponible. */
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
      // 401 = Nexo GSS no reconoce la llave de SynerLink (SYNERLINK_JWT_PUBLIC_KEY) o no acepta el scope.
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
