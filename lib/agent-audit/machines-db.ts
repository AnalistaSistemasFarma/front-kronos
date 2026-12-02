import "server-only";
import { sql, withMssqlPool } from "../mssqlPool";
import {
  buildMachinesView,
  type MachinesPayload,
  type MachinesView,
} from "./machines";

/**
 * AGENT AUDIT -> INVENTORY -> MACHINES: storage of the machine snapshots.
 * Table: dbo.agent_machine_snapshot (prisma/manual/2026-11-30-agent-machine-snapshot-*.sql,
 * no Prisma model). One row per machine and sample; rows older than
 * RETENTION_DAYS are deleted on every publish.
 */

export const RETENTION_DAYS = 30;

export class MachinesUnavailableError extends Error {
  constructor() {
    super("La vista de máquinas aún no está habilitada en este ambiente.");
  }
}

const isMissingTable = (e: unknown) =>
  [207, 208].includes((e as { number?: number } | null)?.number ?? 0);

async function withTable<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isMissingTable(e)) throw new MachinesUnavailableError();
    throw e;
  }
}

export async function saveMachineSnapshots(
  p: MachinesPayload,
): Promise<{ saved: number }> {
  const rows = p.machines.map((m) => ({
    code: m.code,
    payload: JSON.stringify(m),
  }));
  return withTable(async () => {
    const r = await withMssqlPool((pool) =>
      pool
        .request()
        .input("rows", sql.NVarChar(sql.MAX), JSON.stringify(rows))
        .input("sampledAt", sql.DateTime2(0), new Date(p.sampledAt))
        .input("collector", sql.NVarChar(80), p.collectorHost)
        .input("retention", sql.Int, RETENTION_DAYS).query(`
          SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
          BEGIN TRAN;
          INSERT INTO dbo.agent_machine_snapshot (machine_code, sampled_at, collector_host, payload_json)
          SELECT j.code, @sampledAt, @collector, j.payload
          FROM OPENJSON(@rows) WITH (code NVARCHAR(40), payload NVARCHAR(MAX)) j;
          DECLARE @saved INT = @@ROWCOUNT;
          DELETE FROM dbo.agent_machine_snapshot WHERE sampled_at < DATEADD(DAY, -@retention, SYSUTCDATETIME());
          COMMIT TRAN;
          SELECT @saved AS saved;
        `),
    );
    return {
      saved: Number((r.recordset as { saved?: number }[])[0]?.saved ?? 0),
    };
  });
}

/** Latest snapshot of each machine (last RETENTION_DAYS), with the fleet capacity. */
export async function readLatestMachines(
  now: Date = new Date(),
): Promise<MachinesView> {
  return withTable(async () => {
    const r = await withMssqlPool((pool) =>
      pool.request().query(`
        SELECT s.machine_code, s.sampled_at, s.payload_json
        FROM dbo.agent_machine_snapshot s
        JOIN (
          SELECT machine_code, MAX(id) AS id FROM dbo.agent_machine_snapshot GROUP BY machine_code
        ) last ON last.id = s.id
        ORDER BY s.machine_code;
      `),
    );
    return buildMachinesView(
      (
        r.recordset as {
          machine_code: string;
          sampled_at: Date;
          payload_json: string;
        }[]
      ).map((row) => ({
        sampledAt: row.sampled_at,
        payload: row.payload_json,
      })),
      now,
    );
  });
}
