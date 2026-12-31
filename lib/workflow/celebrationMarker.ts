import { sql, withMssqlPool } from '../mssqlPool';
import { ORION_SIGNATURE_FIELD_TYPE } from '../orion/fieldType';
import { orionInternalTaskSql } from '../orion/internalTasks';

/**
 * May the screen throw emojis for this close or authorization? (2026-12-30) Nothing of the SGC is celebrated, also
 * when it is closed from a general page. The mark is `process_category.sgc_templates_only`, never the visible name.
 * Signatures are not celebrated either: `has_signature` is 1 when the process has a digital signature field in use or
 * when the request has a task of the signature service.
 */
export type ProcessMark = { sgc_templates_only?: boolean | number | null; has_signature?: number | null };

/** Only an exact «no» to both on every linked process counts: a missing process, mark or column means no celebration. */
export function mayCelebrate(marks: readonly ProcessMark[]): boolean {
  return marks.length > 0 && marks.every((m) => (m.sgc_templates_only === false || m.sgc_templates_only === 0) && m.has_signature === 0);
}

/** A task about signing («Solicitud de Firma», «Firmar documento»), but not «Confirmar» or «en firme». */
export function isSignatureTaskName(name: unknown): boolean {
  const plain = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /(?<![a-z])firm(?:as?|ar|ad[ao]s?|antes?)(?![a-z])/.test(plain);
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
      .input('signature_field', sql.NVarChar(30), ORION_SIGNATURE_FIELD_TYPE)
      .query<ProcessMark>(`
        SELECT pc.sgc_templates_only,
          CASE WHEN EXISTS (
            SELECT 1 FROM process_form_field pff
            WHERE pff.id_process_category = linked.id_process_category
              AND pff.field_type = @signature_field AND pff.active = 1
          ) OR EXISTS (
            SELECT 1 FROM task_request_general trg
            LEFT JOIN task_process_category tpc ON tpc.id = trg.id_task
            WHERE trg.id_request_general = @id_request AND ${orionInternalTaskSql('trg', 'tpc')}
          ) THEN 1 ELSE 0 END AS has_signature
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
