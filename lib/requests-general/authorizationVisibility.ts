/**
 * Which authorizations a person sees (moved here on 2026-12-28 from the authorization-activities route, so
 * the list, its counters and the home page share ONE rule). Aliases: trg = task_request_general,
 * tpc = task_process_category, rg = requests_general, c = company. Parameter: @idUser.
 */
export const AUTHORIZATION_VISIBILITY_SQL = `
          tpc.is_authorization = 1
          AND tpc.type_authorization IS NOT NULL
          AND (
            trg.id_assigned = @idUser
            OR (
              trg.id_assigned IS NULL
              AND c.id_company IN (
                SELECT cu.id_company
                FROM company_user cu
                INNER JOIN subprocess_user_company suc ON suc.id_company_user = cu.id_company_user
                WHERE cu.id_user = @idUser
              )
              AND tpc.type_authorization IN (
                SELECT ut.type_authorization
                FROM user_types_authorization ut
                WHERE ut.id_user = @idUser
              )
              AND EXISTS (
                SELECT 1
                FROM department_user du_c
                INNER JOIN department_user du_a ON du_a.id_department = du_c.id_department
                WHERE du_c.id_user = rg.id_requester
                  AND du_a.id_user = @idUser
              )
            )
          )`;

/** 1 for a task that shows in Autorizaciones when it is assigned to the person (same first two conditions), else 0. */
export const IS_AUTHORIZATION_SQL = 'CASE WHEN tpc.is_authorization = 1 AND tpc.type_authorization IS NOT NULL THEN 1 ELSE 0 END';
