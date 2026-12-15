import 'server-only';
import sql from 'mssql';
import type { Prisma } from '../../app/generated/prisma';

/**
 * ATTENDANCE PILOT - live, read-only connection to the CronoSeg database (CRONOSEG on SERFARMA03).
 * Enabled with ATT_SOURCE=cronoseg plus ATT_CRONOSEG_SERVER / _DATABASE / _USER / _PASSWORD (server .env only).
 * Every statement goes through `assertReadOnly`: only a single SELECT / WITH statement is accepted, so nothing in
 * SynerLink can change CronoSeg data even though the account it uses has more rights.
 */

declare global {
  var __attCronosegPool: Promise<sql.ConnectionPool> | undefined;
}

export function isCronosegSource(): boolean {
  return (process.env.ATT_SOURCE ?? '').trim().toLowerCase() === 'cronoseg';
}

function config(): sql.config {
  const server = process.env.ATT_CRONOSEG_SERVER ?? '';
  const [host, port] = server.split(',');
  return {
    server: host,
    port: port ? Number(port) : undefined,
    database: process.env.ATT_CRONOSEG_DATABASE ?? 'CRONOSEG',
    user: process.env.ATT_CRONOSEG_USER ?? '',
    password: process.env.ATT_CRONOSEG_PASSWORD ?? '',
    options: { encrypt: false, trustServerCertificate: true, appName: 'synerlink-attendance-readonly', readOnlyIntent: true },
    pool: { max: 5, min: 0, idleTimeoutMillis: 60_000 },
    requestTimeout: 60_000,
    connectionTimeout: 15_000,
  };
}

async function pool(): Promise<sql.ConnectionPool> {
  if (!global.__attCronosegPool) {
    global.__attCronosegPool = new sql.ConnectionPool(config()).connect().catch((e) => {
      global.__attCronosegPool = undefined;
      throw e;
    });
  }
  return global.__attCronosegPool;
}

const FORBIDDEN = /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|deny|exec|execute|sp_|xp_|backup|restore|dbcc|shutdown|kill|openrowset|opendatasource|into)\b/i;

/** Rejects anything that is not one read-only statement. Exported for tests. */
export function assertReadOnly(text: string): void {
  const body = text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (!/^(select|with)\b/i.test(body)) throw new Error('CronoSeg source: only SELECT statements are allowed');
  if (body.replace(/;\s*$/, '').includes(';')) throw new Error('CronoSeg source: a single statement is allowed');
  if (FORBIDDEN.test(body)) throw new Error('CronoSeg source: statement contains a forbidden keyword');
}

/** Turns a Prisma.sql template into text with @p0..@pN placeholders and its values. Exported for tests. */
export function toParameterized(query: Prisma.Sql): { text: string; values: unknown[] } {
  const strings = query.strings;
  let text = strings[0];
  for (let i = 1; i < strings.length; i++) text += `@p${i - 1}${strings[i]}`;
  return { text, values: [...query.values] };
}

export async function cronosegQuery<T = Record<string, unknown>>(query: Prisma.Sql): Promise<T[]> {
  const { text, values } = toParameterized(query);
  assertReadOnly(text);
  const request = (await pool()).request();
  values.forEach((v, i) => request.input(`p${i}`, v as never));
  const result = await request.query(`SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; ${text}`);
  return result.recordset as T[];
}
