import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';

/**
 * Checks that somebody can authorize a purchase request BEFORE it is sent.
 *
 * The authorization task has no fixed person: it goes to a pool (authorization type
 * + a department shared with the requester + access to the company). If the pool is
 * empty the request would wait forever and nobody would be told. Same rule as
 * authorizationVisibilitySql, and the requester never counts: nobody decides their
 * own request (canDecideAuthorization).
 */

export interface AuthorizerCoverage {
  /** Active authorization tasks of the process. */
  tasks: { task: string; authorizers: number }[];
  /** SynerLink departments of the requester. */
  departments: string[];
}

/** User-facing reason (Spanish), or null when every authorization task has somebody. PURE. */
export function missingAuthorizerMessage(coverage: AuthorizerCoverage): string | null {
  if (coverage.tasks.length === 0) return 'El flujo de compras de esta compañía no tiene una tarea de autorización activa';
  if (coverage.tasks.every((t) => t.authorizers > 0)) return null;
  if (coverage.departments.length === 0) {
    return 'Su usuario no tiene departamento en SynerLink y por eso nadie recibiría la solicitud. Pida a Tecnología que se lo asigne';
  }
  return `En esta compañía no hay quien autorice las compras de su departamento (${coverage.departments.join(', ')}). Pida a Tecnología que asigne un autorizador`;
}

export async function authorizerCoverage(params: {
  companyId: number;
  processId: number;
  requesterId: string;
}): Promise<AuthorizerCoverage> {
  const pool = await sql.connect(sqlConfig);
  const r = await pool
    .request()
    .input('company', sql.Int, params.companyId)
    .input('process', sql.Int, params.processId)
    .input('requester', sql.NVarChar(255), params.requesterId).query(`
      SELECT tpc.task,
             (SELECT COUNT(*) FROM [user] u
               WHERE u.isActive = 1
                 AND u.id <> @requester
                 AND (
                   EXISTS (SELECT 1 FROM user_task_request_general fixed WHERE fixed.id_task = tpc.id AND fixed.id_user = u.id)
                   OR (
                     NOT EXISTS (SELECT 1 FROM user_task_request_general fixed WHERE fixed.id_task = tpc.id)
                     AND EXISTS (SELECT 1 FROM user_types_authorization ut
                                  WHERE ut.id_user = u.id AND ut.type_authorization = tpc.type_authorization)
                     AND EXISTS (SELECT 1 FROM company_user cu
                                  INNER JOIN subprocess_user_company suc ON suc.id_company_user = cu.id_company_user
                                  WHERE cu.id_user = u.id AND cu.id_company = @company)
                     AND EXISTS (SELECT 1 FROM department_user du_c
                                  INNER JOIN department_user du_a ON du_a.id_department = du_c.id_department
                                  WHERE du_c.id_user = @requester AND du_a.id_user = u.id)
                   )
                 )) AS authorizers
        FROM task_process_category tpc
       WHERE tpc.id_process_category = @process AND tpc.active = 1 AND tpc.is_authorization = 1;
      SELECT DISTINCT d.department
        FROM department_user du
       INNER JOIN department d ON d.id_department = du.id_department
       WHERE du.id_user = @requester
       ORDER BY d.department;`);
  const [tasks, departments] = r.recordsets as unknown as [
    { task: string; authorizers: number }[],
    { department: string }[],
  ];
  return { tasks, departments: departments.map((d) => String(d.department).trim()) };
}
