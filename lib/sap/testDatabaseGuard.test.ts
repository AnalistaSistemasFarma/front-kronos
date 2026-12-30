import { afterEach, expect, it, vi } from 'vitest';
import { canWriteInSap } from './testDatabaseGuard';

const deployment = (env: Record<string, string>) => {
  const none = { NEXT_PUBLIC_SENTRY_ENVIRONMENT: '', SYNERLINK_ENTORNO: '', ONEDRIVE_ROOT_FOLDER: '', PORT: '' };
  for (const [name, value] of Object.entries({ ...none, NODE_ENV: 'production', ...env })) vi.stubEnv(name, value);
};

afterEach(() => vi.unstubAllEnvs());

it('production writes in the database of the company', () => {
  deployment({ PORT: '3041' });
  expect(canWriteInSap('DEMO')).toBe(true);
});

it.each([
  ['testing', { PORT: '3030' }],
  ['a deployment that does not say what it is', {}],
  ['development', { NODE_ENV: 'development', PORT: '3003' }],
  ['a production port marked as testing', { PORT: '3003', SYNERLINK_ENTORNO: 'pruebas' }],
  ['a production port with the test folder', { PORT: '3003', ONEDRIVE_ROOT_FOLDER: 'SAPSEND-PRUEBAS' }],
])('%s writes only in the test databases', (_name, env) => {
  deployment(env);
  expect(canWriteInSap('DEMO')).toBe(false);
  expect(canWriteInSap('DEMO_z_PRUEBAS_')).toBe(false);
  expect(canWriteInSap(undefined)).toBe(false);
  expect(canWriteInSap('z_PRUEBAS_DEMO')).toBe(true);
});
