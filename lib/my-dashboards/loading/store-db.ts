/**
 * Database side of the slice loader (server only). Tables from
 * prisma/manual/2026-12-22-my-dashboards-loading-*.sql:
 *
 *   dashboard_fact_slice    last result of a slice (gzip), 72 hours, shared by every process;
 *   dashboard_load_lease    who reads a lane now;
 *   dashboard_load_stat     measured cost per source and company (design guard).
 *
 * Only this module reads dashboard_fact_slice, always by exact key (./slices.ts), after the
 * caller decided the scope of the viewer. Without the tables the dashboards still work: results
 * stay in the memory of the process.
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { getPool, sql } from '../../mssqlPool';
import type { LaneLease, SliceStore } from './slice-loader';
import { packFacts, unpackFacts, type SliceRef, type StoredSlice } from './slices';
import type { LoadStat } from '../load-cost';

const zip = promisify(gzip);
const unzip = promisify(gunzip);

export const SLICE_RETENTION_HOURS = 72;
/** A result larger than this (compressed) stays only in memory. */
const MAX_PAYLOAD_BYTES = 12 * 1024 * 1024;
/** Facts kept in the memory of the process, so a filter click does not read the payload again. */
const MEMORY_MAX_FACTS = 300_000;
const MEMORY_IDLE_MS = 10 * 60_000;
const PURGE_EVERY_MS = 60 * 60_000;
const MISSING_TABLE_RETRY_MS = 5 * 60_000;

const SETTINGS = 'SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 3000;';

let missingUntil = 0;
/** true when the error is "the script was not applied here"; the store is skipped for a while. */
function isMissingTable(error: unknown): boolean {
  if (!/Invalid object name 'dbo\.dashboard_/i.test(error instanceof Error ? error.message : String(error))) return false;
  if (Date.now() >= missingUntil) console.warn('[my-dashboards] loading tables not found: results stay in the memory of this process.');
  missingUntil = Date.now() + MISSING_TABLE_RETRY_MS;
  return true;
}
const tablesMissing = () => Date.now() < missingUntil;

interface MemoryEntry extends StoredSlice {
  usedAt: number;
}

/** Small process cache in front of the table: least recently used first out, bounded by facts. */
export function createSliceMemory(maxFacts = MEMORY_MAX_FACTS, idleMs = MEMORY_IDLE_MS, now: () => number = Date.now) {
  const map = new Map<string, MemoryEntry>();
  let total = 0;
  const drop = (key: string) => {
    const e = map.get(key);
    if (!e) return;
    total -= e.set.facts.length;
    map.delete(key);
  };
  return {
    get(key: string): StoredSlice | undefined {
      const e = map.get(key);
      if (!e) return undefined;
      e.usedAt = now();
      map.delete(key);
      map.set(key, e);
      return e;
    },
    put(key: string, value: StoredSlice): void {
      drop(key);
      for (const [k, e] of map) if (now() - e.usedAt > idleMs) drop(k);
      while (map.size > 0 && total + value.set.facts.length > maxFacts) drop(map.keys().next().value as string);
      if (value.set.facts.length > maxFacts) return;
      map.set(key, { ...value, usedAt: now() });
      total += value.set.facts.length;
    },
    drop,
  };
}

declare global {
  var __dashboardSliceMemory: ReturnType<typeof createSliceMemory> | undefined;
}
const memory = (globalThis.__dashboardSliceMemory ??= createSliceMemory());

interface HeaderRow {
  slice_key: string;
  source_key: string;
  id_company: number;
  loaded_ms: string | number;
}

function sameScope(row: { source_key: string; id_company: number }, ref: SliceRef): boolean {
  return row.source_key === ref.sourceKey && Number(row.id_company) === ref.company.id;
}

let lastPurge = 0;
async function purgeOld(): Promise<void> {
  if (Date.now() - lastPurge < PURGE_EVERY_MS) return;
  lastPurge = Date.now();
  const pool = await getPool();
  await pool.request().input('h', sql.Int, SLICE_RETENTION_HOURS).query(`${SETTINGS}
    DELETE TOP (500) FROM dbo.dashboard_fact_slice WHERE loaded_at < DATEADD(hour, -@h, SYSUTCDATETIME());`);
}

const EPOCH_MS = "DATEDIFF_BIG(millisecond, '1970-01-01', loaded_at)";

export const dbSliceStore: SliceStore = {
  async read(refs) {
    const out = new Map<string, StoredSlice>();
    if (refs.length === 0) return out;
    const oldest = Date.now() - SLICE_RETENTION_HOURS * 3_600_000;
    const fromMemory = () => {
      for (const r of refs) {
        const hit = memory.get(r.key);
        if (hit && hit.loadedAt >= oldest) out.set(r.key, hit);
      }
      return out;
    };
    if (tablesMissing()) return fromMemory();
    try {
      const pool = await getPool();
      const byKey = new Map(refs.map((r) => [r.key, r]));
      const headers = pool.request().input('h', sql.Int, SLICE_RETENTION_HOURS);
      refs.forEach((r, i) => headers.input(`k${i}`, sql.Char(64), r.key));
      const found = (
        await headers.query<HeaderRow>(`${SETTINGS}
          SELECT slice_key, source_key, id_company, ${EPOCH_MS} AS loaded_ms
            FROM dbo.dashboard_fact_slice
           WHERE slice_key IN (${refs.map((_, i) => `@k${i}`).join(', ')})
             AND loaded_at >= DATEADD(hour, -@h, SYSUTCDATETIME());`)
      ).recordset;
      for (const row of found) {
        const ref = byKey.get(row.slice_key.trim());
        if (!ref || !sameScope(row, ref)) continue;
        const loadedAt = Number(row.loaded_ms);
        // The table is the truth: the copy in memory is used only when it is that same result.
        const hit = memory.get(ref.key);
        if (hit?.loadedAt === loadedAt) {
          out.set(ref.key, hit);
          continue;
        }
        const payload = (
          await pool.request().input('k', sql.Char(64), ref.key).query<HeaderRow & { payload: Buffer }>(`${SETTINGS}
            SELECT slice_key, source_key, id_company, ${EPOCH_MS} AS loaded_ms, payload
              FROM dbo.dashboard_fact_slice WHERE slice_key = @k;`)
        ).recordset[0];
        if (!payload || !sameScope(payload, ref)) continue;
        const value: StoredSlice = { set: unpackFacts((await unzip(payload.payload)).toString('utf8')), loadedAt: Number(payload.loaded_ms) };
        memory.put(ref.key, value);
        out.set(ref.key, value);
      }
      // Results too large for the table live only in memory.
      const stored = new Set(found.map((row) => row.slice_key.trim()));
      for (const r of refs) {
        const hit = stored.has(r.key) ? undefined : memory.get(r.key);
        if (hit && hit.loadedAt >= oldest) out.set(r.key, hit);
      }
      return out;
    } catch (error) {
      if (!isMissingTable(error)) console.error('[my-dashboards] stored results not read:', error instanceof Error ? error.message : error);
      return fromMemory();
    }
  },

  async write(ref, value, loadMs) {
    const packed = packFacts(value.set);
    // The packed copy shares repeated texts: much smaller than the rows as they came.
    memory.put(ref.key, { set: unpackFacts(packed), loadedAt: value.loadedAt });
    if (tablesMissing()) return;
    try {
      const payload = await zip(Buffer.from(packed, 'utf8'), { level: 4 });
      const pool = await getPool();
      await pool
        .request()
        .input('source', sql.NVarChar(64), ref.sourceKey)
        .input('company', sql.Int, ref.company.id)
        .input('rate', sql.Float, loadMs / ref.months)
        .input('ms', sql.Int, Math.round(loadMs))
        .input('months', sql.Int, ref.months)
        .input('facts', sql.Int, value.set.facts.length)
        .query(`${SETTINGS}
          UPDATE dbo.dashboard_load_stat WITH (UPDLOCK, SERIALIZABLE)
             SET ms_per_month = ms_per_month * 0.7 + @rate * 0.3, samples = samples + 1, last_ms = @ms,
                 last_months = @months, last_facts = @facts, measured_at = SYSUTCDATETIME()
           WHERE source_key = @source AND id_company = @company;
          IF @@ROWCOUNT = 0
            INSERT INTO dbo.dashboard_load_stat (source_key, id_company, ms_per_month, samples, last_ms, last_months, last_facts)
            VALUES (@source, @company, @rate, 1, @ms, @months, @facts);`);
      if (payload.length > MAX_PAYLOAD_BYTES) return;
      await pool
        .request()
        .input('k', sql.Char(64), ref.key)
        .input('source', sql.NVarChar(64), ref.sourceKey)
        .input('company', sql.Int, ref.company.id)
        .input('at', sql.BigInt, value.loadedAt)
        .input('ms', sql.Int, Math.round(loadMs))
        .input('facts', sql.Int, value.set.facts.length)
        .input('payload', sql.VarBinary(sql.MAX), payload)
        .query(`${SETTINGS}
          DECLARE @loaded DATETIME2(3) = DATEADD(millisecond, @at % 1000, DATEADD(second, CAST(@at / 1000 AS INT), CAST('1970-01-01' AS DATETIME2(3))));
          UPDATE dbo.dashboard_fact_slice
             SET loaded_at = @loaded, load_ms = @ms, fact_count = @facts, payload = @payload
           WHERE slice_key = @k;
          IF @@ROWCOUNT = 0
            INSERT INTO dbo.dashboard_fact_slice (slice_key, source_key, id_company, loaded_at, load_ms, fact_count, payload)
            VALUES (@k, @source, @company, @loaded, @ms, @facts, @payload);`);
      await purgeOld();
    } catch (error) {
      if (!isMissingTable(error)) throw error;
    }
  },
};

const OWNER = `${hostname().slice(0, 40)}:${process.pid}:${randomUUID().slice(0, 8)}`;

/** One row per lane; the clock is the one of the database. `owner` identifies who holds it. */
export const createDbLaneLease = (owner: string): LaneLease => ({
  async acquire(lane, ttlMs) {
    if (tablesMissing()) return true; // as before the leases: one read at a time in this process
    try {
      const pool = await getPool();
      const r = await pool
        .request()
        .input('lane', sql.NVarChar(200), lane)
        .input('owner', sql.NVarChar(80), owner)
        .input('ttl', sql.Int, ttlMs)
        .query<{ held: number }>(`${SETTINGS}
          DECLARE @now DATETIME2(3) = SYSUTCDATETIME(), @held BIT = 0;
          UPDATE dbo.dashboard_load_lease
             SET owner = @owner, expires_at = DATEADD(millisecond, @ttl, @now), wanted_at = NULL
           WHERE lane = @lane AND (owner = @owner OR expires_at < @now);
          IF @@ROWCOUNT = 1 SET @held = 1;
          ELSE IF NOT EXISTS (SELECT 1 FROM dbo.dashboard_load_lease WHERE lane = @lane)
          BEGIN
            INSERT INTO dbo.dashboard_load_lease (lane, owner, expires_at) VALUES (@lane, @owner, DATEADD(millisecond, @ttl, @now));
            SET @held = 1;
          END
          ELSE UPDATE dbo.dashboard_load_lease SET wanted_at = @now WHERE lane = @lane;
          SELECT CAST(@held AS INT) AS held;`);
      return r.recordset[0]?.held === 1;
    } catch (error) {
      if (isMissingTable(error)) return true;
      // 2627: another process created the row at the same time. 1222: the row is locked. Try again.
      const code = (error as { number?: number }).number;
      if (code === 2627 || code === 1222) return false;
      throw error;
    }
  },
  async renew(lane, ttlMs) {
    if (tablesMissing()) return { held: true, wanted: false };
    const pool = await getPool();
    const r = await pool
      .request()
      .input('lane', sql.NVarChar(200), lane)
      .input('owner', sql.NVarChar(80), owner)
      .input('ttl', sql.Int, ttlMs)
      .query<{ wanted: number }>(`${SETTINGS}
        UPDATE dbo.dashboard_load_lease
           SET expires_at = DATEADD(millisecond, @ttl, SYSUTCDATETIME())
        OUTPUT CASE WHEN INSERTED.wanted_at >= DATEADD(second, -5, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS wanted
         WHERE lane = @lane AND owner = @owner;`);
    return { held: r.recordset.length === 1, wanted: r.recordset[0]?.wanted === 1 };
  },
  async release(lane) {
    if (tablesMissing()) return;
    const pool = await getPool();
    await pool
      .request()
      .input('lane', sql.NVarChar(200), lane)
      .input('owner', sql.NVarChar(80), owner)
      .query(`${SETTINGS}
        UPDATE dbo.dashboard_load_lease SET expires_at = '2000-01-01' WHERE lane = @lane AND owner = @owner;`);
  },
});

export const dbLaneLease = createDbLaneLease(OWNER);

/** Measured cost of the sources (design guard). Empty without the table. */
export async function readLoadStats(sourceKeys: readonly string[]): Promise<LoadStat[]> {
  if (sourceKeys.length === 0 || tablesMissing()) return [];
  try {
    const pool = await getPool();
    const request = pool.request();
    sourceKeys.forEach((k, i) => request.input(`s${i}`, sql.NVarChar(64), k));
    const r = await request.query<{ source_key: string; id_company: number; ms_per_month: number }>(`${SETTINGS}
      SELECT source_key, id_company, ms_per_month FROM dbo.dashboard_load_stat
       WHERE source_key IN (${sourceKeys.map((_, i) => `@s${i}`).join(', ')});`);
    return r.recordset.map((x) => ({ source: x.source_key, companyId: Number(x.id_company), msPerMonth: Number(x.ms_per_month) }));
  } catch (error) {
    if (!isMissingTable(error)) console.error('[my-dashboards] load history not read:', error instanceof Error ? error.message : error);
    return [];
  }
}
