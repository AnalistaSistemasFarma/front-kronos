/**
 * PERMISOS API — firma de JWT compactos EdDSA (Ed25519), SOLO servidor (2026-11-30).
 *
 * Lo comparten los tokens que SynerLink manda a Nexo GSS / API SAP (portal-terceros.ts,
 * lib/nexo-gss/inspect.ts) y el documento de configuración de reportes (lib/nexo-gss/config.ts).
 * Llave: SAP_API_SYNERLINK_PRIVATE_KEY (ver resolveSapApiConfig en subject-rules.ts). La llave
 * nunca sale de aquí (ni al navegador ni a los registros).
 */
import 'server-only';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

let cachedKey: { pem: string; key: KeyObject } | null = null;

/** Llave privada (en caché por PEM). Lanza si el PEM no es una llave privada válida. */
export function privateKey(pem: string): KeyObject {
  if (cachedKey?.pem !== pem) cachedKey = { pem, key: createPrivateKey(pem) };
  return cachedKey.key;
}

/** JWS compacto con encabezado {"alg":"EdDSA","typ":"JWT"}. */
export function signEdDsaJwt(privateKeyPem: string, payload: Record<string, unknown>): string {
  const header = b64url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const input = `${header}.${body}`;
  return `${input}.${b64url(sign(null, Buffer.from(input), privateKey(privateKeyPem)))}`;
}
