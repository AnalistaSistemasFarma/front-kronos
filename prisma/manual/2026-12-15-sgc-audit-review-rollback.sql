/*
  ROLLBACK — SGC · signed periodic review of the audit trail (2026-12-15). Deploy the previous CODE first.
  Signed reviews are GxP records: refuses if there are rows unless
  EXEC sp_set_session_context N'sgc_audit_review_rollback_accepts_loss', 1;
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
BEGIN
  RAISERROR(N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or the CI database kronos_ci.', 16, 1);
  RETURN;
END;

DECLARE @n INT = 0;
IF OBJECT_ID(N'sgc.audit_review', N'U') IS NOT NULL EXEC sp_executesql N'SELECT @n = COUNT(*) FROM sgc.audit_review', N'@n INT OUTPUT', @n = @n OUTPUT;
IF @n > 0 AND ISNULL(CAST(SESSION_CONTEXT(N'sgc_audit_review_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51881, N'There are signed audit-trail reviews: set sgc_audit_review_rollback_accepts_loss to confirm.', 1;

-- Controlled change of the sgc schema (logged in sgc.ddl_event_log; DROP/ALTER are refused without it).
EXEC sp_set_session_context N'sgc_ddl_autorizado', 1;
EXEC sp_set_session_context N'sgc_ddl_motivo', N'SGC validation COD-11 rollback (2026-12-15): drop sgc.audit_review and its insert-only trigger.';

BEGIN TRAN;

IF OBJECT_ID(N'[sgc].[audit_review_solo_insercion]', N'TR') IS NOT NULL DROP TRIGGER [sgc].[audit_review_solo_insercion];
IF OBJECT_ID(N'sgc.audit_review', N'U') IS NOT NULL DROP TABLE [sgc].[audit_review];

-- Automatic validation: both objects gone, or nothing.
IF OBJECT_ID(N'sgc.audit_review', N'U') IS NOT NULL OR OBJECT_ID(N'[sgc].[audit_review_solo_insercion]', N'TR') IS NOT NULL
BEGIN
  ROLLBACK TRAN;
  THROW 51883, N'The rollback did not remove sgc.audit_review and its trigger: rolled back.', 1;
END;

COMMIT TRAN;

EXEC sp_set_session_context N'sgc_ddl_autorizado', NULL;
EXEC sp_set_session_context N'sgc_ddl_motivo', NULL;

SELECT DB_NAME() AS db, OBJECT_ID(N'sgc.audit_review', N'U') AS audit_review;
