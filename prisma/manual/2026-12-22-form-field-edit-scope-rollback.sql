-- ROLLBACK of 2026-12-22-form-field-edit-scope (TEST or PROD).
-- Run only after the previous version of the code is active. Every editable field goes back to 'anyone'.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') BEGIN RAISERROR(N'Wrong database', 16, 1); RETURN; END
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.process_form_field', N'edit_scope') IS NOT NULL
BEGIN
  ALTER TABLE dbo.process_form_field DROP CONSTRAINT CK_process_form_field_edit_scope;
  ALTER TABLE dbo.process_form_field DROP CONSTRAINT DF_process_form_field_edit_scope;
  ALTER TABLE dbo.process_form_field DROP COLUMN edit_scope;
END

COMMIT TRANSACTION;
