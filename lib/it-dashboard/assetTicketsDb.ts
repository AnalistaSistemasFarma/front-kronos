import { sql, withMssqlPool } from '../mssqlPool';
import { ticketSubject, type AssetTicket, type AssetTicketInput } from './assetTickets';

/** Help-desk cases linked to the asset (case.id_active), newest first. */
export async function listAssetTickets(assetId: number): Promise<AssetTicket[]> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().input('asset', sql.Int, assetId).query(`
      SELECT TOP 200 c.id_case, c.subject_case, c.case_type, c.[priority], c.creation_date,
             sc.status, ut.name AS technician
      FROM [case] c
      LEFT JOIN status_case sc ON sc.id_status_case = c.id_status_case
      LEFT JOIN subprocess_user_company suc ON suc.id_subprocess_user_company = c.id_technical
      LEFT JOIN company_user cut ON cut.id_company_user = suc.id_company_user
      LEFT JOIN [user] ut ON ut.id = cut.id_user
      WHERE c.id_active = @asset
      ORDER BY c.id_case DESC`);
    return (r.recordset as Array<Record<string, unknown>>).map((x) => ({
      id: Number(x.id_case),
      subject: String(x.subject_case ?? ''),
      caseType: String(x.case_type ?? ''),
      priority: String(x.priority ?? ''),
      status: String(x.status ?? ''),
      technician: (x.technician as string | null) ?? null,
      createdAt: x.creation_date ? new Date(x.creation_date as string).toISOString() : null,
    }));
  });
}

/**
 * Creates a help-desk case linked to the asset (same tables as «Crear Nuevo
 * Caso»: case + category_case). Company = company of the asset; requester =
 * the signed-in user's company_user in that company (or any of theirs).
 * One batch, one transaction, COMMIT or ROLLBACK in the same batch.
 */
export async function createAssetTicket(assetId: number, input: AssetTicketInput, userEmail: string): Promise<number | 'no-asset' | 'no-user'> {
  return withMssqlPool(async (pool) => {
    const asset = await pool
      .request()
      .input('asset', sql.Int, assetId)
      .query(`SELECT id_company_asset AS company, label, name FROM assets WHERE id = @asset`);
    const a = asset.recordset[0] as { company: number | null; label: string | null; name: string | null } | undefined;
    if (!a) return 'no-asset';
    const r = await pool
      .request()
      .input('asset', sql.Int, assetId)
      .input('company', sql.Int, a.company)
      .input('email', sql.NVarChar(320), userEmail)
      .input('description', sql.NVarChar(4000), input.description)
      .input('subject', sql.NVarChar(1000), ticketSubject(a, input.subject))
      .input('caseType', sql.NVarChar(50), input.caseType)
      .input('priority', sql.NVarChar(50), input.priority)
      .input('site', sql.NVarChar(100), input.site)
      .input('technician', sql.Int, input.technicianId)
      .input('department', sql.Int, input.departmentId)
      .input('category', sql.Int, input.categoryId)
      .input('subcategory', sql.Int, input.subcategoryId)
      .input('activity', sql.Int, input.activityId).query(`
        SET XACT_ABORT ON;
        SET LOCK_TIMEOUT 5000;
        DECLARE @req int, @new int;
        SELECT TOP 1 @req = cu.id_company_user
        FROM [user] u JOIN company_user cu ON cu.id_user = u.id
        WHERE LOWER(u.email) = LOWER(@email)
        ORDER BY CASE WHEN cu.id_company = @company THEN 0 ELSE 1 END, cu.id_company_user;
        IF @req IS NULL
        BEGIN
          SELECT CAST(NULL AS int) AS id_case, N'no-user' AS reason;
          RETURN;
        END;
        BEGIN TRY
          BEGIN TRAN;
          DECLARE @ids TABLE (id int);
          INSERT INTO [case] ([description], subject_case, creation_date, id_technical, requester, place,
                              id_department, case_type, [priority], company, id_status_case, email, id_active)
          OUTPUT INSERTED.id_case INTO @ids
          VALUES (@description, @subject, SYSDATETIME(), @technician, @req, @site,
                  @department, @caseType, @priority, @company, 1, @email, @asset);
          SELECT @new = id FROM @ids;
          INSERT INTO category_case (id_case, id_category, id_subcategory, id_activity)
          VALUES (@new, @category, @subcategory, @activity);
          IF @new IS NULL OR NOT EXISTS (SELECT 1 FROM category_case WHERE id_case = @new)
          BEGIN
            ROLLBACK;
            THROW 50001, N'Case validation failed. Nothing was changed.', 1;
          END;
          COMMIT;
          SELECT @new AS id_case, N'created' AS reason;
        END TRY
        BEGIN CATCH
          IF @@TRANCOUNT > 0 ROLLBACK;
          THROW;
        END CATCH;`);
    const row = r.recordset?.[0] as { id_case: number | null; reason: string } | undefined;
    if (!row || row.reason === 'no-user' || row.id_case == null) return 'no-user';
    return Number(row.id_case);
  });
}
