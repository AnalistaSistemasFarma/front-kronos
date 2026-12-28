/**
 * Allowlist of the read-only connections a catalog source may use (server only).
 *
 *   kronos               SynerLink database. Uses VIEWS_DATABASE_URL (read-only login
 *                        kronos_views_ro) when it points to the SAME database as the app;
 *                        otherwise (e.g. testing, where VIEWS_DATABASE_URL points elsewhere)
 *                        the app pool, with READ UNCOMMITTED and SELECT built by sql-builder.ts.
 *   nexo_views           views published by Nexo GSS, read with the SynerLink token (views:read).
 *                        Only when SAP_API_URL + SAP_API_SYNERLINK_PRIVATE_KEY are set.
 *   sap_views_<company>  SQL views of a SAP company database. Only when the environment defines
 *                        DATA_CATALOG_SQL_SAP_VIEWS_<COMPANY> (sqlserver://host:port;database=..;
 *                        user=<read-only login>;password=..). No variable = not offered.
 *
 * The administrator picks one of these keys; a connection string never comes from the database
 * or the browser.
 */
import { SAP_VIEWS_CONNECTION_KEY } from './sap-views';
import { NEXO_VIEWS_CONNECTION_KEY } from './nexo-views';
import { nexoReadEnabled } from '../nexo-gss/read';
import 'server-only';
import sql from 'mssql';
import { getPool, sql as appSql } from '../mssqlPool';
import { parseViewsDatabaseUrl } from '../custom-views/roDb';
import { connectionKeysFromEnv, CONNECTION_ENV_PREFIX } from './connection-keys';
import type { CatalogSqlQuery } from './sql-builder';
import { SAP_CONNECTION_KEY } from './sap-documents';
import { brandText } from '../brand/config';

export { connectionKeysFromEnv };

declare global {
  var __dataCatalogPools: Map<string, Promise<sql.ConnectionPool>> | undefined;
}

const pools = (global.__dataCatalogPools ??= new Map());

function databaseOf(url: string | undefined): string | null {
  const m = /;\s*database\s*=\s*([^;]+)/i.exec(url ?? '');
  return m ? m[1].trim().toLowerCase() : null;
}

function poolFor(key: string, url: string): Promise<sql.ConnectionPool> {
  let p = pools.get(key);
  if (!p) {
    p = new sql.ConnectionPool(parseViewsDatabaseUrl(url)).connect().catch((error: unknown) => {
      pools.delete(key);
      throw error;
    });
    pools.set(key, p);
  }
  return p;
}

/** Which physical pool serves a key (for the admin screen; never the connection string). */
export function describeConnection(key: string): { key: string; label: string; available: boolean; readOnlyLogin: boolean } {
  if (key === 'kronos') {
    const ro = Boolean(process.env.VIEWS_DATABASE_URL) && databaseOf(process.env.VIEWS_DATABASE_URL) === databaseOf(process.env.DATABASE_URL);
    return { key, label: brandText('SynerLink (KRONOS)'), available: true, readOnlyLogin: ro };
  }
  const url = process.env[`${CONNECTION_ENV_PREFIX}${key.toUpperCase()}`];
  return { key, label: `Vistas SAP · ${key.replace(/^sap_views_/, '').toUpperCase()}`, available: Boolean(url), readOnlyLogin: Boolean(url) };
}

export function listConnections() {
  const sap = (process.env.MY_DASHBOARDS_SAP_SOURCES ?? 'on').trim().toLowerCase() !== 'off';
  return [
    ...connectionKeysFromEnv(process.env).map(describeConnection),
    { key: SAP_CONNECTION_KEY, label: 'SAP Business One · Service Layer (documentos, solo lectura)', available: sap, readOnlyLogin: true },
    { key: SAP_VIEWS_CONNECTION_KEY, label: 'SAP Business One · vistas expuestas al Service Layer (solo lectura)', available: sap, readOnlyLogin: true },
    { key: NEXO_VIEWS_CONNECTION_KEY, label: 'Nexo GSS · vistas publicadas (solo lectura, espejo cuando esté activo)', available: nexoReadEnabled(), readOnlyLogin: true },
  ];
}

/** Runs a query built by sql-builder.ts on an allowlisted connection. */
export async function execOnConnection(key: string, q: CatalogSqlQuery): Promise<Array<Record<string, unknown>>> {
  if (!connectionKeysFromEnv(process.env).includes(key)) throw new Error(`connection not allowed: ${key}`);
  let request: sql.Request;
  let types: typeof sql;
  if (key === 'kronos') {
    const views = process.env.VIEWS_DATABASE_URL;
    if (views && databaseOf(views) === databaseOf(process.env.DATABASE_URL)) {
      request = (await poolFor('kronos_ro', views)).request();
      types = sql;
    } else {
      request = (await getPool()).request();
      types = appSql;
    }
  } else {
    request = (await poolFor(key, process.env[`${CONNECTION_ENV_PREFIX}${key.toUpperCase()}`] ?? '')).request();
    types = sql;
  }
  for (const input of q.inputs) {
    const type =
      input.type === 'int' ? types.Int : input.type === 'date' ? types.Date : input.type === 'float' ? types.Float : types.NVarChar(4000);
    request.input(input.name, type, input.value);
  }
  const result = await request.query(q.text);
  return (result.recordset ?? []) as Array<Record<string, unknown>>;
}
