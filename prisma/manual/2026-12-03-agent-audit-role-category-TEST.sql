/*
  MANUAL SCRIPT (TEST) — Agent audit → staff type by role (2026-12-03, requested by Nicolás Rivera, project 21 conv 165).
  WHAT IT DOES (idempotent, additive only; new table, existing data untouched):
    - dbo.ai_role_category  editable catalog of staff type per job title (role):
        company_key  company key (lib/agent-audit/adoption-model.ts companyKey) or '*' = every company;
        role_name    normalized role (upper case, no accents);
        category     office | plant | quality_lab | field_sales.
      Written by the app (POST /api/chat/auditoria/adopcion/role-category). No names or ID numbers are stored.
  No Prisma model (raw SQL, same as dbo.ai_headcount_snapshot). Lock risk: none (CREATE on a new object).
  VALIDATION: if the table or its unique index are missing at the end, ROLLBACK and THROW; otherwise COMMIT.
  ROLLBACK SCRIPT: 2026-12-03-agent-audit-role-category-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51771, N'Unexpected database for this script.', 1;
BEGIN TRY BEGIN TRAN;
IF OBJECT_ID(N'[dbo].[ai_role_category]', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[ai_role_category] (
    [id]           INT IDENTITY(1,1) NOT NULL,
    [company_key]  NVARCHAR(30)   NOT NULL CONSTRAINT [DF_airc_company] DEFAULT (N'*'),
    [role_name]    NVARCHAR(200)  NOT NULL,
    [category]     NVARCHAR(20)   NOT NULL,
    [updated_by]   NVARCHAR(200)  NULL,
    [updated_at]   DATETIME2(0)   NOT NULL CONSTRAINT [DF_airc_updated] DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT [PK_ai_role_category] PRIMARY KEY ([id]),
    CONSTRAINT [CK_airc_category] CHECK ([category] IN (N'office', N'plant', N'quality_lab', N'field_sales'))
  );
END;
IF OBJECT_ID(N'[dbo].[ai_role_category]', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ai_role_category_company_role' AND object_id = OBJECT_ID(N'[dbo].[ai_role_category]'))
  CREATE UNIQUE INDEX [UX_ai_role_category_company_role] ON [dbo].[ai_role_category] ([company_key], [role_name]);
IF OBJECT_ID(N'[dbo].[ai_role_category]', N'U') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ai_role_category_company_role' AND is_unique = 1 AND object_id = OBJECT_ID(N'[dbo].[ai_role_category]'))
BEGIN
  ROLLBACK;
  THROW 51772, N'Validation failed: dbo.ai_role_category was not created with its unique index.', 1;
END;
COMMIT;
SELECT N'ok' AS result, COUNT(*) AS row_count FROM dbo.ai_role_category;
END TRY
BEGIN CATCH IF @@TRANCOUNT > 0 ROLLBACK; THROW; END CATCH;
