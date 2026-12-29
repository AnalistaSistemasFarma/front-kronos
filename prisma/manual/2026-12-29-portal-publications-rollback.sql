-- ROLLBACK of 2026-12-29-portal-publications-TEST.sql / -PROD.sql.
-- Removes the publish permission (and its grants) and drops both tables WITH their data.
-- DATA LOSS: if there are publications, it STOPS unless the session accepts it:
--   EXEC sp_set_session_context N'portal_publications_accept_loss', 1;
-- Back up portal_publication and portal_publication_review first. Idempotent.
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51465, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @HasData BIT = 0;
IF OBJECT_ID(N'dbo.portal_publication', N'U') IS NOT NULL
  EXEC sp_executesql N'SELECT @h = CASE WHEN EXISTS (SELECT 1 FROM dbo.portal_publication) THEN 1 ELSE 0 END',
                     N'@h BIT OUTPUT', @h = @HasData OUTPUT;
IF @HasData = 1 AND ISNULL(CAST(SESSION_CONTEXT(N'portal_publications_accept_loss') AS INT), 0) <> 1
  THROW 51466, N'There are publications. Back them up and set portal_publications_accept_loss = 1 to continue.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  DELETE suc FROM dbo.subprocess_user_company suc
  JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
  WHERE s.subprocess_url = N'/process/export-po-clarification/publish';
  DELETE FROM dbo.subprocess WHERE subprocess_url = N'/process/export-po-clarification/publish';

  IF OBJECT_ID(N'dbo.portal_publication_review', N'U') IS NOT NULL DROP TABLE dbo.portal_publication_review;
  IF OBJECT_ID(N'dbo.portal_publication', N'U') IS NOT NULL DROP TABLE dbo.portal_publication;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.portal_publication', N'U') AS publication_table,
       (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = N'/process/export-po-clarification/publish') AS publish_permission;
