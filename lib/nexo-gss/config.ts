/**
 * NEXO GSS — documento firmado con la configuración vigente de reportes (2026-11-30), SOLO servidor.
 *
 * GET /api/integrations/nexo-gss/config lo devuelve como JWS compacto EdDSA firmado con
 * SAP_API_SYNERLINK_PRIVATE_KEY (mismo emisor y audiencia que los demás tokens de SynerLink:
 * resolveSapApiConfig). Payload: iss, aud, sub «synerlink-config», jti, iat, exp = iat + 300,
 * scope «config:reports», views y users (solo activos; ver buildReportConfigBody). Falla cerrado:
 * sin llave, error de base o documento fuera de límites → no se firma nada.
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import { privateKey, signEdDsaJwt } from '../api-permissions/jws';
import { resolveSapApiConfig } from '../api-permissions/subject-rules';
import { loadReportConfigRows } from './db';
import { REPORT_LIMITS, buildReportConfigBody } from './rules';

export const REPORT_CONFIG_SUBJECT = 'synerlink-config';
export const REPORT_CONFIG_SCOPE = 'config:reports';
export const REPORT_CONFIG_LIFETIME_SECONDS = 300;

export type SignedConfigResult = { status: 'ok'; jws: string } | { status: 'not_configured' } | { status: 'error' };

export async function buildSignedReportConfig(): Promise<SignedConfigResult> {
  const config = resolveSapApiConfig(process.env);
  if (!config.ok) return { status: 'not_configured' };
  try {
    privateKey(config.privateKeyPem);
  } catch {
    console.error('[nexo-gss] SAP_API_SYNERLINK_PRIVATE_KEY no es una llave privada válida');
    return { status: 'not_configured' };
  }
  try {
    const rows = await loadReportConfigRows();
    const body = buildReportConfigBody(rows.views, rows.users);
    if (!body.ok) {
      console.error(`[nexo-gss] Configuración no enviada: ${body.error}`);
      return { status: 'error' };
    }
    if (body.skipped.length > 0) {
      console.error(`[nexo-gss] Filas omitidas por no cumplir las reglas: ${body.skipped.join(', ')}`);
    }
    const now = Math.floor(Date.now() / 1000);
    const jws = signEdDsaJwt(config.privateKeyPem, {
      iss: config.issuer,
      aud: config.audience,
      sub: REPORT_CONFIG_SUBJECT,
      jti: randomUUID(),
      iat: now,
      exp: now + REPORT_CONFIG_LIFETIME_SECONDS,
      scope: REPORT_CONFIG_SCOPE,
      views: body.views,
      users: body.users,
    });
    if (Buffer.byteLength(jws) > REPORT_LIMITS.maxDocumentBytes) {
      console.error('[nexo-gss] Configuración no enviada: el documento pasa de 1 MB');
      return { status: 'error' };
    }
    return { status: 'ok', jws };
  } catch (error) {
    console.error('[nexo-gss] No se pudo armar la configuración:', error instanceof Error ? error.message : 'error');
    return { status: 'error' };
  }
}
