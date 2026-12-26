import { sql, withMssqlPool } from '../mssqlPool';
import { brandText } from '../brand/config';

/**
 * View without download (2026-11-24, Calidad OLP condition to avoid validating the modules): the attachments of a request
 * of a flow with RESTRICTED ACCESS are only seen by its participants and only in the secure viewer (no download or
 * print). Other requests are unchanged.
 */
export async function requestViewOnly(requestId: number): Promise<boolean> {
  if (!Number.isInteger(requestId) || requestId <= 0) return false;
  return withMssqlPool(async (pool) => {
    const r = await pool
      .request()
      .input('r', sql.Int, requestId)
      .query<{ restricted_access: boolean | null }>(
        'SELECT TOP 1 pc.restricted_access FROM process_category_request_general pcrg INNER JOIN process_category pc ON pc.id = pcrg.id_process_category WHERE pcrg.id_request_general = @r'
      );
    return Boolean(r.recordset[0]?.restricted_access);
  });
}

export const VIEW_ONLY_MESSAGE = brandText('Este flujo es de solo consulta: los adjuntos se ven en el visor de SynerLink y no se descargan.');

/** Only PDFs and images can be shown in the secure viewer. */
export function viewableInline(name: string, mime?: string | null): boolean {
  return /\.(pdf|png|jpe?g|gif|webp)$/i.test(name) || /^(application\/pdf|image\/(png|jpe?g|gif|webp))/i.test(String(mime ?? ''));
}
