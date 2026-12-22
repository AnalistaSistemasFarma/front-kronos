-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Who may edit a form field while the request is open (project 62):
--   anyone   = whoever can open the request (current behavior, default for every field);
--   reviewer = an AI agent or the person with an open task in the request.
-- Additive and idempotent. No existing field changes its behavior.
-- Rollback: 2026-12-22-form-field-edit-scope-rollback.sql

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' BEGIN RAISERROR(N'Wrong database: run this script on KRONOSDB_PRUEBAS', 16, 1); RETURN; END
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.process_form_field', N'edit_scope') IS NULL
  ALTER TABLE dbo.process_form_field ADD edit_scope NVARCHAR(20) NOT NULL
    CONSTRAINT DF_process_form_field_edit_scope DEFAULT (N'anyone')
    CONSTRAINT CK_process_form_field_edit_scope CHECK (edit_scope IN (N'anyone', N'reviewer'));

COMMIT TRANSACTION;

SELECT COL_LENGTH(N'dbo.process_form_field', N'edit_scope') AS edit_scope_len;
