import { sql, withMssqlPool } from '../mssqlPool';

/**
 * May the screen throw emojis for this close or authorization? (2026-12-30) Nothing of the SGC is celebrated, also
 * when it is closed from a general page. The mark is `process_category.sgc_templates_only`, never the visible name.
 */
export type ProcessMark = { sgc_templates_only?: boolean | number | null };

/** Only an exact «no» on every linked process counts: a missing process, mark or column means no celebration. */
export function mayCelebrate(marks: readonly ProcessMark[]): boolean {
  return marks.length > 0 && marks.every((m) => m.sgc_templates_only === false || m.sgc_templates_only === 0);
}

const MAX_WAIT_MS = 1500;

/** It never throws and never holds the answer: the close is what matters. `processId` adds a process to those linked. */
export async function requestMayCelebrate(requestId: unknown, processId?: unknown): Promise<boolean> {
  const id = Number(requestId);
  if (!Number.isInteger(id) || id <= 0) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let query: sql.Request | undefined;
  let gaveUp = false;
  const read = withMssqlPool(async (pool) => {
    if (gaveUp) return false;
    query = pool.request();
    const { recordset } = await query
      .input('id_request', sql.Int, id)
      .input('id_process', sql.Int, Number(processId) || null)
      .query<ProcessMark>(`
        SELECT pc.sgc_templates_only
        FROM (
          SELECT id_process_category FROM process_category_request_general WHERE id_request_general = @id_request
          UNION
          SELECT @id_process WHERE @id_process IS NOT NULL
        ) linked
        LEFT JOIN process_category pc ON pc.id = linked.id_process_category
      `);
    return mayCelebrate(recordset);
  }).catch((e: unknown) => {
    console.warn('[celebration] mark not read:', e instanceof Error ? e.message : e);
    return false;
  });
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      gaveUp = true;
      resolve(false);
      query?.cancel();
    }, MAX_WAIT_MS);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
