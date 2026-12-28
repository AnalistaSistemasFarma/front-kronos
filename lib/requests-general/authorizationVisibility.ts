/**
 * Which authorizations a person sees (moved here on 2026-12-28 from the authorization-activities route, so
 * the list, its counters and the home page share ONE rule). Aliases: trg = task_request_general,
 * tpc = task_process_category, rg = requests_general, c = company. Parameter: @idUser.
 *
 * `companies` and `types` are the subqueries with the companies and authorization types of the person. The
 * list passes them inline (its route keeps that check in sight). The home page fills table variables first
 * (AUTHORIZATION_SCOPE_SETUP_SQL): inline, SQL Server read company_user again for each row, up to 56,000
 * pages for one person on the testing data.
 */
export const authorizationVisibilitySql = (companies: string, types: string): string => `
          tpc.is_authorization = 1
          AND tpc.type_authorization IS NOT NULL
          AND (
            trg.id_assigned = @idUser
            OR (
              trg.id_assigned IS NULL
              AND c.id_company IN (${companies}
              )
              AND tpc.type_authorization IN (${types}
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

/** Same rule, after AUTHORIZATION_SCOPE_SETUP_SQL in the same batch. */
export const AUTHORIZATION_SCOPE_SETUP_SQL = `
  DECLARE @companies TABLE (id_company INT NOT NULL PRIMARY KEY);
  DECLARE @types TABLE (type_authorization INT NOT NULL PRIMARY KEY);
  INSERT INTO @types
  SELECT DISTINCT ut.type_authorization
    FROM user_types_authorization ut
   WHERE ut.id_user = @idUser;
  IF EXISTS (SELECT 1 FROM @types)
    INSERT INTO @companies
    SELECT DISTINCT cu.id_company
      FROM company_user cu
     INNER JOIN subprocess_user_company suc ON suc.id_company_user = cu.id_company_user
     WHERE cu.id_user = @idUser;`;
export const SCOPED_AUTHORIZATION_VISIBILITY_SQL = authorizationVisibilitySql(
  'SELECT id_company FROM @companies',
  'SELECT type_authorization FROM @types'
);

/** 1 for a task that shows in Autorizaciones when it is assigned to the person (same first two conditions), else 0. */
export const IS_AUTHORIZATION_SQL = 'CASE WHEN tpc.is_authorization = 1 AND tpc.type_authorization IS NOT NULL THEN 1 ELSE 0 END';
