/**
 * Temporary block of a flow (process_block). Copy of lib/requests-general/processBlock*.ts: this server ships without
 * the application's lib folder. test/process-block.test.ts checks that both write the same sentence.
 * Fail-safe: without the table nothing is blocked.
 */
import { Prisma } from './db.js';
import type { TxClient } from './write.js';

const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function formatBlockDate(value: string): string {
  const d = new Date(new Date(value).getTime() - BOGOTA_OFFSET_MS);
  const hour = d.getUTCHours();
  const date = `${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
  if (hour === 0 && d.getUTCMinutes() === 0) return date;
  return `${date} a las ${hour % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${hour < 12 ? 'a. m.' : 'p. m.'}`;
}

export function processBlockMessage(reason: string, endsAt: string): string {
  const text = reason.trim();
  return `Este módulo está bloqueado por: ${text}${/[.!?…]$/.test(text) ? '' : '.'} Estará disponible el ${formatBlockDate(endsAt).replace(/\.$/, '')}.`;
}

/** Sentence for the person when the process is blocked right now, or null. */
export async function activeBlockMessage(tx: Pick<TxClient, '$queryRaw'>, idProcess: number): Promise<string | null> {
  const rows = await tx.$queryRaw<{ reason?: string; ends_at?: string }[]>(Prisma.sql`
    IF OBJECT_ID(N'dbo.process_block', N'U') IS NOT NULL
      SELECT TOP 1 reason, CONVERT(varchar(23), ends_at, 126) + 'Z' AS ends_at
      FROM dbo.process_block
      WHERE id_process_category = ${idProcess} AND cancelled_at IS NULL
        AND starts_at <= SYSUTCDATETIME() AND ends_at > SYSUTCDATETIME()
      ORDER BY ends_at DESC
    ELSE
      SELECT TOP 0 CAST(NULL AS nvarchar(300)) AS reason, CAST(NULL AS varchar(24)) AS ends_at
  `);
  const row = Array.isArray(rows) ? rows[0] : undefined;
  return row?.reason && row.ends_at ? processBlockMessage(row.reason, row.ends_at) : null;
}
