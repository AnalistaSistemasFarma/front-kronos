/**
 * API PERMISSIONS — compact EdDSA (Ed25519) JWT signing, SERVER only (2026-11-30).
 *
 * Shared by the tokens SynerLink sends to Nexo GSS / API SAP (portal-terceros.ts,
 * lib/nexo-gss/inspect.ts) and by the report configuration document (lib/nexo-gss/config.ts).
 * Key: SAP_API_SYNERLINK_PRIVATE_KEY (see resolveSapApiConfig in subject-rules.ts). The key
 * never leaves this module (not to the browser, not to the logs).
 */
import 'server-only';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

let cachedKey: { pem: string; key: KeyObject } | null = null;

/** Private key (cached per PEM). Throws if the PEM is not a valid private key. */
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
