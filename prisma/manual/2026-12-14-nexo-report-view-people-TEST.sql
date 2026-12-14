/*
  KRONOSDB_PRUEBAS: SynerLink people who may see a published Nexo GSS report view (nexo_report_view_person).
  2026-12-14. REQUIRES: 2026-11-30-nexo-gss-report-views and dbo.[user].
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  Rollback: 2026-12-14-nexo-report-view-people-rollback.sql.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 53401, N'KRONOSDB_PRUEBAS only.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.nexo_report_view', N'U') IS NULL
BEGIN ROLLBACK TRANSACTION; THROW 53402, N'Missing nexo_report_view (apply 2026-11-30-nexo-gss-report-views first).', 1; END;
IF OBJECT_ID(N'dbo.nexo_report_view_person', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[nexo_report_view_person] (
    [id_nexo_report_view] INT NOT NULL,
    [id_user] NVARCHAR(255) NOT NULL,
    [created_by] NVARCHAR(320) NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [nexo_report_view_person_created_at_df] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [nexo_report_view_person_pkey] PRIMARY KEY CLUSTERED ([id_nexo_report_view], [id_user]),
    CONSTRAINT [nexo_report_view_person_view_fkey] FOREIGN KEY ([id_nexo_report_view])
      REFERENCES [dbo].[nexo_report_view]([id_nexo_report_view]) ON DELETE CASCADE ON UPDATE NO ACTION
  );
  CREATE NONCLUSTERED INDEX [nexo_report_view_person_user_idx]
    ON [dbo].[nexo_report_view_person]([id_user]);
END;
IF OBJECT_ID(N'dbo.nexo_report_view_person', N'U') IS NULL
BEGIN ROLLBACK TRANSACTION; THROW 53403, N'Validation failed: table not created.', 1; END;
COMMIT TRANSACTION;
SELECT OBJECT_ID(N'dbo.nexo_report_view_person', N'U') AS nexo_report_view_person_oid;
