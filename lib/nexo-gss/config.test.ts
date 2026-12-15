import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./db', () => ({
  loadReportConfigRows: vi.fn(async () => ({
    views: [{ name: 'OLP_InventarioB1SLQuery', company: 'ONELATAM', orderBy: 'Llave', fieldsJson: '["Llave","ItemCode"]', active: true }],
    users: [
      {
        name: 'reporte-olp',
        company: 'ONELATAM',
        passwordHash: `$2b$12$${'a'.repeat(53)}`,
        active: true,
        viewNames: ['OLP_InventarioB1SLQuery'],
      },
    ],
  })),
}));

import { buildSignedReportConfig } from './config';

const ENV_KEYS = ['SAP_API_URL', 'SAP_API_SYNERLINK_PRIVATE_KEY', 'SAP_API_SYNERLINK_ISSUER', 'SAP_API_AUDIENCE'] as const;
const saved: Record<string, string | undefined> = {};

describe('Nexo GSS: documento firmado', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');

  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.SAP_API_URL = 'http://localhost:8443';
    process.env.SAP_API_SYNERLINK_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    delete process.env.SAP_API_SYNERLINK_ISSUER;
    delete process.env.SAP_API_AUDIENCE;
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('JWS EdDSA con iss/aud de SynerLink, scope config:reports y exp = iat + 300', async () => {
    const result = await buildSignedReportConfig();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const [header, payload, signature] = result.jws.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'EdDSA', typ: 'JWT' });
    expect(verify(null, Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    expect(claims).toMatchObject({
      iss: 'synerlink',
      aud: 'gss-sap-api',
      sub: 'synerlink-config',
      scope: 'config:reports',
      views: [{ name: 'OLP_InventarioB1SLQuery', company: 'ONELATAM', order: 'Llave', fields: ['Llave', 'ItemCode'] }],
      users: [{ name: 'reporte-olp', company: 'ONELATAM', views: ['OLP_InventarioB1SLQuery'] }],
    });
    expect(claims.exp - claims.iat).toBe(300);
    expect(claims.jti).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sin llave configurada no firma nada', async () => {
    delete process.env.SAP_API_SYNERLINK_PRIVATE_KEY;
    expect(await buildSignedReportConfig()).toEqual({ status: 'not_configured' });
  });
});
