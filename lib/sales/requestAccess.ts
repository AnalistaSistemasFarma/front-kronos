import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { prisma } from '../prisma';
import { getSalesAccess } from './access';

/**
 * Owner of the request's process (user_process_category_request_general). Flows that create the
 * order automatically (direct order) leave no human task, so the owner would otherwise be locked out.
 */
export const PROCESS_OWNER_CLAUSE = `OR EXISTS (
          SELECT 1 FROM process_category_request_general pcrg
          INNER JOIN user_process_category_request_general upcrg ON upcrg.id_process_category = pcrg.id_process_category
          WHERE pcrg.id_request_general = rg.id AND upcrg.id_user = @u
        )`;

/**
 * ¿Puede el usuario ver la oferta de venta enlazada a esta solicitud? El solicitante,
 * quien tenga o haya tenido una tarea de ella (autorizadores), el pool del tipo de
 * autorización de sus tareas en la empresa, o quien lea Ventas en la empresa.
 * Mismo criterio que Compras (lib/purchases/requestAccess.ts).
 */
export async function canReadLinkedSale(email: string, requestId: number, idCompany: number): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return false;
  const pool = await sql.connect(sqlConfig);
  const r = await pool
    .request()
    .input('req', sql.Int, requestId)
    .input('u', sql.NVarChar(50), user.id)
    .query(`
      SELECT TOP 1 1 AS ok FROM requests_general rg
      WHERE rg.id = @req AND (
        rg.id_requester = @u
        OR EXISTS (SELECT 1 FROM task_request_general t
                   WHERE t.id_request_general = rg.id AND (t.id_assigned = @u OR t.id_executor_final = @u))
        OR EXISTS (
          SELECT 1 FROM task_request_general t
          INNER JOIN task_process_category tpc ON tpc.id = t.id_task
          WHERE t.id_request_general = rg.id AND tpc.is_authorization = 1 AND tpc.type_authorization IS NOT NULL
            AND tpc.type_authorization IN (SELECT ut.type_authorization FROM user_types_authorization ut WHERE ut.id_user = @u)
            AND rg.id_company IN (SELECT cu.id_company FROM company_user cu WHERE cu.id_user = @u)
        )
        ${PROCESS_OWNER_CLAUSE}
      );`);
  if (r.recordset.length > 0) return true;
  return (await getSalesAccess(email)).some((a) => a.idCompany === idCompany && a.canRead);
}

/** Offer linked to a request: the flow link (sales_authorization) or the offer saved as draft (sales_offer_draft). */
export async function saleLinkOfRequest(requestId: number): Promise<{ idCompany: number; docEntry: number; orderDocEntry: number | null } | null> {
  const pool = await sql.connect(sqlConfig);
  const r = await pool.request().input('r', sql.Int, requestId).query(
    `SELECT TOP 1 id_company, doc_entry, order_doc_entry FROM dbo.sales_authorization WHERE id_request_general = @r
     IF @@ROWCOUNT = 0
       SELECT TOP 1 id_company, doc_entry, NULL AS order_doc_entry FROM dbo.sales_offer_draft WHERE id_request_general = @r;`
  );
  const sets = (r.recordsets as unknown as Record<string, unknown>[][]) ?? [];
  const row = (sets.find((x) => x.length) ?? [])[0] as { id_company: number; doc_entry: number; order_doc_entry: number | null } | undefined;
  return row ? { idCompany: Number(row.id_company), docEntry: Number(row.doc_entry), orderDocEntry: row.order_doc_entry == null ? null : Number(row.order_doc_entry) } : null;
}
