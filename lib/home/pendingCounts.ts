import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import { AUTHORIZATION_SCOPE_SETUP_SQL, IS_AUTHORIZATION_SQL, SCOPED_AUTHORIZATION_VISIBILITY_SQL } from '../requests-general/authorizationVisibility';
import type { PendingCounts } from './pendingCountsCache';

/**
 * «Le toca a usted» of the home page (2026-12-28). Each number is the one its page shows:
 *   - authorizations: same visibility and same pending statuses (not 2 nor 3) as Autorizaciones;
 *   - tasks: tasks assigned to the person whose status group is «Pendientes» in Asignadas (not 2, 3 nor 7),
 *     without the ones that are already in the first number.
 */
export const PENDING_AUTHORIZATIONS_SQL = `${AUTHORIZATION_SCOPE_SETUP_SQL}
  SELECT COUNT(*) AS n
    FROM task_request_general trg
   INNER JOIN requests_general rg ON rg.id = trg.id_request_general
   INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
   INNER JOIN types_authorization tp ON tp.id = tpc.type_authorization
   INNER JOIN company c ON c.id_company = rg.id_company
   WHERE trg.id_status NOT IN (2, 3) AND ${SCOPED_AUTHORIZATION_VISIBILITY_SQL}`;

export const PENDING_TASKS_SQL = `
  SELECT COUNT(*) AS n
    FROM task_request_general trg
   INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
   INNER JOIN requests_general rg ON rg.id = trg.id_request_general
   INNER JOIN company c ON c.id_company = rg.id_company
   INNER JOIN [user] requester ON requester.id = rg.id_requester
   WHERE trg.id_assigned = @idUser
     AND trg.id_status NOT IN (2, 3, 7)
     AND ${IS_AUTHORIZATION_SQL} = 0`;

export function loadPendingCounts(userId: string): Promise<PendingCounts> {
  return withMssqlPool(async (pool) => {
    const result = await pool
      .request()
      .input('idUser', sql.NVarChar, userId)
      .query(`${PENDING_AUTHORIZATIONS_SQL};\n${PENDING_TASKS_SQL};`);
    const [authorizations, tasks] = result.recordsets as unknown as { n: number }[][];
    return { authorizations: Number(authorizations[0]?.n ?? 0), tasks: Number(tasks[0]?.n ?? 0) };
  });
}
