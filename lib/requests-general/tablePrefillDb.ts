import type sqlTypes from 'mssql';
import { applyTablePrefill, rowsOf, type PrefillField } from './tablePrefill';
import { serializeTableValue } from './tableField';

/**
 * Server side of the table prefill (lib/requests-general/tablePrefill.ts): runs inside the caller's
 * transaction after the request values were written (creation and every save of a task), so the
 * copied rows and the values that produced them are stored together or not at all.
 *
 * `sql` is the caller's mssql module (the same instance as its transaction, see lib/mssqlPool.ts).
 * Returns the ids of the table fields that received rows.
 */
export async function applyTablePrefillToRequest(
  tx: sqlTypes.Transaction,
  sql: typeof sqlTypes,
  requestId: number
): Promise<number[]> {
  // Only processes with at least one table configured with «prefill» pay the extra reads.
  const fieldsResult = await new sql.Request(tx).input('id', sql.Int, requestId).query<PrefillField>(`
    SELECT pff.id, pff.field_label, pff.field_type, pff.config_json
    FROM process_category_request_general pcrg
    INNER JOIN process_form_field pff ON pff.id_process_category = pcrg.id_process_category
    WHERE pcrg.id_request_general = @id AND pff.active = 1 AND pff.field_type = N'table'
      AND EXISTS (
        SELECT 1 FROM process_form_field p2
        WHERE p2.id_process_category = pcrg.id_process_category AND p2.active = 1
          AND p2.field_type = N'table' AND p2.config_json LIKE N'%"prefill"%'
      )`);
  const fields = fieldsResult.recordset;
  if (fields.length === 0) return [];

  const valuesResult = await new sql.Request(tx)
    .input('id', sql.Int, requestId)
    .query<{ id_form_field: number; value_text: string | null }>(
      `SELECT id_form_field, value_text FROM request_form_value WHERE id_request_general = @id`
    );
  const tableIds = new Set(fields.map((f) => f.id));
  const values = new Map(
    valuesResult.recordset.filter((v) => tableIds.has(v.id_form_field)).map((v) => [v.id_form_field, rowsOf(v.value_text)])
  );

  const changed = applyTablePrefill(fields, values);
  for (const [fieldId, rows] of changed) {
    await new sql.Request(tx)
      .input('idRequest', sql.Int, requestId)
      .input('idField', sql.Int, fieldId)
      .input('valueText', sql.NVarChar(sql.MAX), serializeTableValue(rows))
      .query(`
        IF EXISTS (SELECT 1 FROM request_form_value WHERE id_request_general = @idRequest AND id_form_field = @idField)
          UPDATE request_form_value SET value_text = @valueText
          WHERE id_request_general = @idRequest AND id_form_field = @idField;
        ELSE
          INSERT INTO request_form_value (id_request_general, id_form_field, id_option, value_text)
          VALUES (@idRequest, @idField, NULL, @valueText);`);
  }
  return [...changed.keys()];
}
