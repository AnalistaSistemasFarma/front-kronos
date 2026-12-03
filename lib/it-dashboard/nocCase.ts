import { sql, withMssqlPool } from '../mssqlPool';
import { NOC_CASE, nocCaseDescription } from './noc';

/**
 * Opens a help-desk case («Validar Servicio Afectado», Incidente, Alta) when a
 * monitored service is down (2026-12-01). One case per outage: a new one is
 * only created when the service has no case or its last case is already
 * closed or cancelled. Everything runs in one batch and one transaction
 * (XACT_ABORT, COMMIT or ROLLBACK in the same batch).
 *
 * Requester: the person who registered the service in that company; if not
 * found, someone with the Dashboard TI subprocess in that company.
 * Returns the new case id, or null when nothing was created.
 */
export async function openNocCase(
  targetId: number,
  s: { name: string; kind: string; target: string; detail: string }
): Promise<number | null> {
  const description = nocCaseDescription({ ...s, detectedAt: new Date() });
  return withMssqlPool(async (pool) => {
    const r = await pool
      .request()
      .input('id', sql.Int, targetId)
      .input('description', sql.NVarChar(1000), description)
      .input('subject', sql.NVarChar(100), NOC_CASE.subject)
      .input('caseType', sql.NVarChar(50), NOC_CASE.caseType)
      .input('priority', sql.NVarChar(50), NOC_CASE.priority)
      .input('site', sql.NVarChar(100), NOC_CASE.site)
      .input('category', sql.NVarChar(200), NOC_CASE.category)
      .input('subcategory', sql.NVarChar(200), NOC_CASE.subcategory)
      .input('activity', sql.NVarChar(200), NOC_CASE.activity)
      .input('department', sql.NVarChar(200), `${NOC_CASE.department}%`).query(`
        SET XACT_ABORT ON;
        SET LOCK_TIMEOUT 5000;
        DECLARE @company int, @createdBy nvarchar(320), @prev int;
        DECLARE @cat int, @sub int, @act int, @dep int, @req int, @reqEmail nvarchar(320), @new int;
        BEGIN TRY
          BEGIN TRAN;
          SELECT @company = t.id_company, @createdBy = t.created_by, @prev = t.id_case
          FROM it_noc_target t WITH (UPDLOCK, HOLDLOCK) WHERE t.id = @id AND t.active = 1;

          -- Still an open case for this service: nothing to do.
          IF @company IS NULL OR (@prev IS NOT NULL AND EXISTS (
              SELECT 1 FROM [case] c LEFT JOIN status_case sc ON sc.id_status_case = c.id_status_case
              WHERE c.id_case = @prev
                AND ISNULL(sc.status, N'') NOT LIKE N'Cerrad%' AND ISNULL(sc.status, N'') NOT LIKE N'Cancelad%'
                AND ISNULL(sc.status, N'') NOT LIKE N'Resuelt%' AND ISNULL(sc.status, N'') NOT LIKE N'Finalizad%'))
          BEGIN
            COMMIT;
            SELECT CAST(NULL AS int) AS id_case, N'exists' AS reason;
            RETURN;
          END;

          SELECT TOP 1 @cat = c.id_category FROM category c WHERE LTRIM(RTRIM(REPLACE(REPLACE(c.category, CHAR(13), N''), CHAR(10), N''))) = @category;
          SELECT TOP 1 @sub = s.id_subcategory FROM subcategory s WHERE s.id_category = @cat AND LTRIM(RTRIM(s.subcategory)) = @subcategory;
          SELECT TOP 1 @act = a.id_activity FROM activity a WHERE a.id_subcategory = @sub AND LTRIM(RTRIM(a.activity)) = @activity;
          SELECT TOP 1 @dep = d.id_department FROM department d WHERE d.department LIKE @department ORDER BY d.id_department;

          SELECT TOP 1 @req = cu.id_company_user, @reqEmail = u.email
          FROM [user] u JOIN company_user cu ON cu.id_user = u.id
          WHERE @createdBy IS NOT NULL AND LOWER(u.email) = LOWER(@createdBy)
          ORDER BY CASE WHEN cu.id_company = @company THEN 0 ELSE 1 END, cu.id_company_user;
          IF @req IS NULL
            SELECT TOP 1 @req = cu.id_company_user, @reqEmail = u.email
            FROM subprocess_user_company x
            JOIN subprocess sp ON sp.id_subprocess = x.id_subprocess
            JOIN company_user cu ON cu.id_company_user = x.id_company_user
            JOIN [user] u ON u.id = cu.id_user
            WHERE sp.subprocess_url = N'/process/help-desk/it-dashboard' AND cu.id_company = @company
            ORDER BY cu.id_company_user;

          IF @cat IS NULL OR @sub IS NULL OR @act IS NULL OR @dep IS NULL OR @req IS NULL
          BEGIN
            ROLLBACK;
            SELECT CAST(NULL AS int) AS id_case, N'missing catalog or requester' AS reason;
            RETURN;
          END;

          DECLARE @ids TABLE (id int);
          INSERT INTO [case] ([description], subject_case, creation_date, id_technical, requester, place,
                              id_department, case_type, [priority], company, id_status_case, email)
          OUTPUT INSERTED.id_case INTO @ids
          VALUES (@description, @subject, SYSDATETIME(), NULL, @req, @site, @dep, @caseType, @priority, @company, 1, @reqEmail);
          SELECT @new = id FROM @ids;

          INSERT INTO category_case (id_case, id_category, id_subcategory, id_activity) VALUES (@new, @cat, @sub, @act);
          UPDATE it_noc_target SET id_case = @new WHERE id = @id;

          IF @new IS NULL OR NOT EXISTS (SELECT 1 FROM category_case WHERE id_case = @new)
          BEGIN
            ROLLBACK;
            THROW 50001, N'NOC case validation failed. Nothing was changed.', 1;
          END;
          COMMIT;
          SELECT @new AS id_case, N'created' AS reason;
        END TRY
        BEGIN CATCH
          IF @@TRANCOUNT > 0 ROLLBACK;
          THROW;
        END CATCH;
      `);
    const row = r.recordset?.[0] as { id_case: number | null; reason: string } | undefined;
    if (row?.reason === 'missing catalog or requester') {
      console.warn('[it-dashboard/noc] case not created: category, activity, department or requester not found');
    }
    return row?.id_case ?? null;
  });
}
