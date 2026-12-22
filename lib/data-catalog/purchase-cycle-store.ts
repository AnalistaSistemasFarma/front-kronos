/**
 * Snapshot tables of the purchase cycle (server only):
 *   purchase_cycle_document   compact copy of the SAP documents (no amounts, no free notes);
 *   purchase_cycle_chain      one row per chain, ready to show;
 *   purchase_cycle_sync       state and last refresh of each company.
 * Created by prisma/manual/2026-12-22-purchase-cycle-snapshot-*.sql.
 */
import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import { prisma } from '../prisma';
import { getPool, sql } from '../mssqlPool';
import { endpointListo } from '../dashboards/venta-diaria/access';
import { closeLaneSession, companySapGetAll, sapCompanies } from '../my-dashboards/db';
import type { LaneLease } from '../my-dashboards/loading/slice-loader';
import { createDbLaneLease } from '../my-dashboards/loading/store-db';
import { SourceUserError } from '../my-dashboards/types';
import { CHAIN_COLUMNS } from './purchase-cycle-columns';
import type { ChainRow, MirrorDoc, MirrorKind } from './purchase-cycle';
import { describeResults, refreshPurchaseCycle, type CycleStore, type CycleSyncState, type RefreshMode } from './purchase-cycle-job';

const WRITE = 'SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;';
const READ = 'SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT 3000;';
const LEASE_MINUTES = 15;
const BATCH = 1000;

const batches = <T>(rows: readonly T[]): T[][] => Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, i) => rows.slice(i * BATCH, (i + 1) * BATCH));
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const json = (rows: unknown) => JSON.stringify(rows);

/** Firm documents never change their number: another number means rows of another SAP database. */
const FIRM_KINDS: readonly MirrorKind[] = ['requests', 'orders', 'receipts', 'invoices', 'creditNotes', 'payments'];

const columnList = CHAIN_COLUMNS.map((c) => c.column).join(', ');

export const sqlCycleStore: CycleStore = {
  async acquire(companyId, owner) {
    const r = await (await getPool()).request().input('c', sql.Int, companyId).input('o', sql.VarChar(80), owner).query(`${WRITE}
      IF NOT EXISTS (SELECT 1 FROM dbo.purchase_cycle_sync WHERE id_company = @c)
        INSERT INTO dbo.purchase_cycle_sync (id_company) SELECT @c WHERE NOT EXISTS (SELECT 1 FROM dbo.purchase_cycle_sync WITH (UPDLOCK, HOLDLOCK) WHERE id_company = @c);
      UPDATE dbo.purchase_cycle_sync SET lease_owner = @o, lease_until = DATEADD(MINUTE, ${LEASE_MINUTES}, SYSUTCDATETIME()), last_started_at = SYSUTCDATETIME()
      OUTPUT INSERTED.sap_database, CONVERT(CHAR(10), INSERTED.cursor_day, 23) AS cursor_day, INSERTED.last_payment
       WHERE id_company = @c AND (lease_until IS NULL OR lease_until < SYSUTCDATETIME());`);
    const row = r.recordset?.[0] as { sap_database: string | null; cursor_day: string | null; last_payment: number } | undefined;
    return row ? { sapDatabase: row.sap_database, cursorDay: row.cursor_day, lastPayment: Number(row.last_payment) } : null;
  },

  async clear(companyId) {
    await (await getPool()).request().input('c', sql.Int, companyId).query(`${WRITE}
      BEGIN TRANSACTION;
      DELETE FROM dbo.purchase_cycle_document WHERE id_company = @c;
      DELETE FROM dbo.purchase_cycle_chain WHERE id_company = @c;
      UPDATE dbo.purchase_cycle_sync SET sap_database = NULL, cursor_day = NULL, last_payment = 0, refreshed_at = NULL WHERE id_company = @c;
      COMMIT TRANSACTION;`);
  },

  async upsertDocuments(companyId, docs) {
    const pool = await getPool();
    let changed = 0;
    for (const part of batches(docs)) {
      const r = await pool
        .request()
        .input('c', sql.Int, companyId)
        .input('k', sql.VarChar(20), part[0].kind)
        .input('firm', sql.Bit, FIRM_KINDS.includes(part[0].kind))
        .input('j', sql.NVarChar(sql.MAX), json(part.map((d) => ({ e: d.entry, n: d.docNum, p: d.payload })))).query(`${WRITE}
        CREATE TABLE #batch (doc_entry INT NOT NULL PRIMARY KEY, doc_num INT NULL, payload NVARCHAR(MAX) NOT NULL);
        INSERT INTO #batch SELECT e, n, p FROM OPENJSON(@j) WITH (e INT, n INT, p NVARCHAR(MAX));
        IF @firm = 1 AND EXISTS (SELECT 1 FROM #batch b JOIN dbo.purchase_cycle_document d ON d.id_company = @c AND d.doc_kind = @k AND d.doc_entry = b.doc_entry WHERE d.doc_num <> b.doc_num)
          THROW 53410, N'A document changed its number: the answer may belong to another company. Nothing was stored.', 1;
        DECLARE @n INT;
        BEGIN TRANSACTION;
        UPDATE d SET doc_num = b.doc_num, payload = b.payload, updated_at = SYSUTCDATETIME()
          FROM dbo.purchase_cycle_document d JOIN #batch b ON d.id_company = @c AND d.doc_kind = @k AND d.doc_entry = b.doc_entry
         WHERE d.payload COLLATE Latin1_General_BIN2 <> b.payload COLLATE Latin1_General_BIN2;
        SET @n = @@ROWCOUNT;
        INSERT INTO dbo.purchase_cycle_document (id_company, doc_kind, doc_entry, doc_num, payload)
        SELECT @c, @k, b.doc_entry, b.doc_num, b.payload FROM #batch b
         WHERE NOT EXISTS (SELECT 1 FROM dbo.purchase_cycle_document d WHERE d.id_company = @c AND d.doc_kind = @k AND d.doc_entry = b.doc_entry);
        SET @n = @n + @@ROWCOUNT;
        COMMIT TRANSACTION;
        SELECT @n AS changed;`);
      changed += Number(r.recordset?.[0]?.changed ?? 0);
    }
    return changed;
  },

  async pruneDocuments(companyId, kind, entries) {
    const r = await (await getPool())
      .request()
      .input('c', sql.Int, companyId)
      .input('k', sql.VarChar(20), kind)
      .input('j', sql.NVarChar(sql.MAX), json(entries)).query(`${WRITE}
      CREATE TABLE #seen (doc_entry INT NOT NULL PRIMARY KEY);
      INSERT INTO #seen SELECT DISTINCT CONVERT(INT, value) FROM OPENJSON(@j);
      DELETE d FROM dbo.purchase_cycle_document d WHERE d.id_company = @c AND d.doc_kind = @k AND NOT EXISTS (SELECT 1 FROM #seen s WHERE s.doc_entry = d.doc_entry);
      SELECT @@ROWCOUNT AS deleted;`);
    return Number(r.recordset?.[0]?.deleted ?? 0);
  },

  async readDocuments(companyId) {
    const r = await (await getPool()).request().input('c', sql.Int, companyId).query(`${READ}
      SELECT doc_kind AS kind, payload FROM dbo.purchase_cycle_document WHERE id_company = @c;`);
    return r.recordset as Array<Pick<MirrorDoc, 'kind' | 'payload'>>;
  },

  async replaceChains(companyId, rows) {
    const pool = await getPool();
    const stored = await pool.request().input('c', sql.Int, companyId).query(`${READ} SELECT chain_key, row_hash FROM dbo.purchase_cycle_chain WHERE id_company = @c;`);
    const before = new Map((stored.recordset as Array<{ chain_key: string; row_hash: string }>).map((r) => [r.chain_key, r.row_hash]));
    const wanted = new Map(rows.map((r) => [r.ChainKey, r]));
    const changed = [...wanted.values()].map((r) => ({ row: r, hash: sha(json(r)) })).filter((x) => before.get(x.row.ChainKey) !== x.hash);
    const gone = [...before.keys()].filter((k) => !wanted.has(k));
    if (changed.length === 0 && gone.length === 0) return 0;
    const remove = [...gone, ...changed.filter((x) => before.has(x.row.ChainKey)).map((x) => x.row.ChainKey)];
    // One transaction: a dashboard never sees a company half replaced for good.
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (const part of batches(remove)) {
        await new sql.Request(tx).input('c', sql.Int, companyId).input('j', sql.NVarChar(sql.MAX), json(part)).query(`${WRITE}
          DELETE t FROM dbo.purchase_cycle_chain t JOIN OPENJSON(@j) j ON t.chain_key = CONVERT(VARCHAR(90), j.value) COLLATE DATABASE_DEFAULT WHERE t.id_company = @c;`);
      }
      for (const part of batches(changed)) {
        await new sql.Request(tx).input('c', sql.Int, companyId).input('j', sql.NVarChar(sql.MAX), json(part.map((x) => ({ ...x.row, row_hash: x.hash })))).query(`${WRITE}
          INSERT INTO dbo.purchase_cycle_chain (id_company, row_hash, ${columnList})
          SELECT @c, j.row_hash, ${CHAIN_COLUMNS.map((c) => `j.${c.name}`).join(', ')}
            FROM OPENJSON(@j) WITH (row_hash CHAR(64), ${CHAIN_COLUMNS.map((c) => `${c.name} ${c.type}`).join(', ')}) j;`);
      }
      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
    return changed.length + gone.length;
  },

  async finish(companyId, owner, state: CycleSyncState, readAt, stats) {
    await (await getPool())
      .request()
      .input('c', sql.Int, companyId)
      .input('o', sql.VarChar(80), owner)
      .input('db', sql.NVarChar(128), state.sapDatabase)
      .input('d', sql.VarChar(10), state.cursorDay)
      .input('p', sql.Int, state.lastPayment)
      .input('at', sql.VarChar(23), readAt.toISOString().slice(0, 23))
      .input('m', sql.VarChar(12), stats.mode)
      .input('calls', sql.Int, stats.calls)
      .input('docs', sql.Int, stats.changedDocuments)
      .input('chains', sql.Int, stats.changedChains)
      .input('ms', sql.Int, stats.durationMs).query(`${WRITE}
      UPDATE dbo.purchase_cycle_sync
         SET sap_database = @db, cursor_day = CONVERT(DATE, @d, 23), last_payment = @p, refreshed_at = CONVERT(DATETIME2(0), @at, 126),
             last_full_at = CASE WHEN @m = 'full' THEN CONVERT(DATETIME2(0), @at, 126) ELSE last_full_at END,
             last_mode = @m, last_calls = @calls, last_changed_documents = @docs, last_changed_chains = @chains, last_duration_ms = @ms, last_error = NULL,
             lease_owner = NULL, lease_until = NULL
       WHERE id_company = @c AND lease_owner = @o;`);
  },

  async fail(companyId, owner, error) {
    await (await getPool()).request().input('c', sql.Int, companyId).input('o', sql.VarChar(80), owner).input('e', sql.NVarChar(400), error).query(`${WRITE}
      UPDATE dbo.purchase_cycle_sync SET last_error = @e, last_error_at = SYSUTCDATETIME(), lease_owner = NULL, lease_until = NULL WHERE id_company = @c AND lease_owner = @o;`);
  },
};

// ---------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------

const LANE_TTL_MS = 30_000;
const LANE_HEARTBEAT_MS = 8_000;
const LANE_POLL_MS = 500;
const LANE_MAX_WAIT_MS = 10 * 60_000;

/**
 * Takes turns with the dashboards: one read at a time per SAP server, in every process. Between
 * two reads the job gives the server up when someone waits for it.
 */
export function laneTurns(lease: LaneLease, closeSession: (lane: string) => Promise<void>, pause = LANE_POLL_MS) {
  let held: string | null = null;
  const release = async () => {
    const lane = held;
    held = null;
    if (!lane) return;
    await closeSession(lane).catch(() => undefined);
    await lease.release(lane).catch(() => undefined);
  };
  const wait = () => new Promise<void>((r) => setTimeout(r, pause));
  return {
    release,
    async run<T>(lane: string, read: () => Promise<T>): Promise<T> {
      if (held === lane) {
        const state = await lease.renew(lane, LANE_TTL_MS);
        if (!state.held) held = null;
        else if (state.wanted) {
          await release();
          await wait();
        }
      } else await release();
      const limit = Date.now() + LANE_MAX_WAIT_MS;
      while (held !== lane) {
        if (await lease.acquire(lane, LANE_TTL_MS)) held = lane;
        else if (Date.now() > limit) throw new Error('the SAP server was busy for too long');
        else await wait();
      }
      const heartbeat = setInterval(() => void lease.renew(lane, LANE_TTL_MS).catch(() => undefined), LANE_HEARTBEAT_MS);
      try {
        return await read();
      } finally {
        clearInterval(heartbeat);
      }
    },
  };
}

/** Handler of job_type purchase_cycle_refresh. Payload: {mode?: "incremental" | "full", companies?: [ids]}. */
export async function runPurchaseCycleJob(payload: { mode?: string; companies?: number[] } | null): Promise<{ ref: string; detail: string }> {
  const mode: RefreshMode = payload?.mode === 'full' ? 'full' : 'incremental';
  const owner = `${os.hostname().slice(0, 40)}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const turns = laneTurns(createDbLaneLease(owner), closeLaneSession);
  const lanes = new Map((await sapCompanies()).map((c) => [c.id, c.lane]));
  const results = await refreshPurchaseCycle(
    {
      store: sqlCycleStore,
      async companies() {
        const rows = await prisma.company.findMany({ select: { id_company: true, company: true, sap_endpoints: true }, orderBy: { id_company: 'asc' } });
        return rows.flatMap((c: { id_company: number; company: string | null; sap_endpoints: Parameters<typeof endpointListo>[0] }) => {
          const endpoint = endpointListo(c.sap_endpoints);
          return endpoint ? [{ id: c.id_company, name: (c.company ?? '').trim(), database: endpoint.companyDB }] : [];
        });
      },
      getAll: (companyId, path, cap) => turns.run(lanes.get(companyId) ?? 'sap', () => companySapGetAll(companyId, path, cap)),
      seal: (text) => sha(text).slice(0, 16),
      owner,
    },
    { mode, companies: Array.isArray(payload?.companies) ? payload.companies.filter(Number.isInteger) : undefined }
  ).finally(turns.release);
  const detail = describeResults(results);
  // The other companies are already stored; the run is reported as failed so the log shows it.
  if (results.some((r) => r.status === 'error')) throw new Error(detail);
  return { ref: mode, detail };
}

// ---------------------------------------------------------------------------
// Read (dashboards)
// ---------------------------------------------------------------------------

export interface CycleSnapshot {
  companyId: number;
  /** When SAP was read (UTC). */
  refreshedAt: Date;
  rows: ChainRow[];
}

/** Stored chains of the given companies that start inside the window. Companies without a first run are absent. */
export async function readCycleSnapshot(companyIds: readonly number[], window: { from: string; to: string }): Promise<CycleSnapshot[]> {
  const ids = companyIds.filter((c) => Number.isInteger(c) && c > 0);
  if (ids.length === 0) return [];
  const request = (await getPool()).request().input('f', sql.VarChar(10), window.from).input('t', sql.VarChar(10), window.to);
  ids.forEach((id, i) => request.input(`c${i}`, sql.Int, id));
  const list = ids.map((_, i) => `@c${i}`).join(', ');
  const select = CHAIN_COLUMNS.map((c) => (c.name === 'ChainDate' ? `CONVERT(CHAR(10), ${c.column}, 23) AS ${c.name}` : `${c.column} AS ${c.name}`)).join(', ');
  let result;
  try {
    result = await request.query(`${READ}
      SELECT id_company, CONVERT(VARCHAR(19), refreshed_at, 126) AS refreshed_at FROM dbo.purchase_cycle_sync WHERE id_company IN (${list}) AND refreshed_at IS NOT NULL;
      SELECT id_company, ${select} FROM dbo.purchase_cycle_chain
       WHERE id_company IN (${list}) AND chain_date BETWEEN CONVERT(DATE, @f, 23) AND CONVERT(DATE, @t, 23)
       ORDER BY id_company, chain_date DESC, chain_key;`);
  } catch (error) {
    if ((error as { number?: number }).number === 208) throw new SourceUserError('Los tiempos de compras todavía no están instalados en este ambiente.', 503);
    throw error;
  }
  const [state, rows] = result.recordsets as unknown as [Array<{ id_company: number; refreshed_at: string }>, Array<Record<string, unknown>>];
  const out = new Map(state.map((s) => [s.id_company, { companyId: s.id_company, refreshedAt: new Date(`${s.refreshed_at}Z`), rows: [] as ChainRow[] }]));
  for (const { id_company, ...row } of rows) out.get(Number(id_company))?.rows.push(row as ChainRow);
  return [...out.values()];
}
