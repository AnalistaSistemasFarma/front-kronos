/**
 * Connection keys allowed by the environment (pure, testable). See ./connections.ts.
 */
export const CONNECTION_ENV_PREFIX = 'DATA_CATALOG_SQL_';

export function connectionKeysFromEnv(env: Record<string, string | undefined>): string[] {
  const sap = Object.keys(env)
    .filter((k) => k.startsWith(`${CONNECTION_ENV_PREFIX}SAP_VIEWS_`) && Boolean(env[k]))
    .map((k) => k.slice(CONNECTION_ENV_PREFIX.length).toLowerCase())
    .filter((k) => /^sap_views_[a-z0-9_]{2,30}$/.test(k))
    .sort();
  return ['kronos', ...sap];
}
