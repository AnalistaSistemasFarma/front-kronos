import { resolveSessionUser } from '../chat/http';
import { sql, withMssqlPool } from '../mssqlPool';
import { checkHelpDeskOperatorAccess } from './access';

const RESOLVED_STATUS = 2;

export type TicketActorResult =
  | { ok: true; userId: string }
  | { ok: false; status: 400 | 401 | 403 | 404 | 409; error: string };

/**
 * Files and assets of a ticket: help-desk technicians, while the ticket is not resolved
 * (same rule as the buttons of view-ticket). The person always comes from the session.
 */
export async function authorizeTicketChange(caseId: unknown): Promise<TicketActorResult> {
  const user = await resolveSessionUser();
  if (!user) return { ok: false, status: 401, error: 'No autorizado' };

  const id = Number(caseId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, status: 400, error: 'Ticket no válido' };

  if (!(await checkHelpDeskOperatorAccess(user.email))) {
    console.warn('[ticket-actor] refused', { caseId: id, userId: user.id });
    return { ok: false, status: 403, error: 'Solo los técnicos de mesa de ayuda pueden cambiar los archivos y activos de un ticket.' };
  }

  const status = await withMssqlPool(async (pool) => {
    const result = await pool.request().input('id', sql.Int, id).query('SELECT id_status_case FROM [case] WHERE id_case = @id');
    return result.recordset[0]?.id_status_case;
  });
  if (status === undefined) return { ok: false, status: 404, error: 'Ticket no encontrado' };
  if (Number(status) === RESOLVED_STATUS) return { ok: false, status: 409, error: 'El ticket está resuelto; ya no admite cambios.' };
  return { ok: true, userId: user.id };
}
