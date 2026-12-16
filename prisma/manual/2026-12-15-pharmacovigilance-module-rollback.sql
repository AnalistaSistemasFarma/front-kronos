-- ROLLBACK of 2026-12-15-pharmacovigilance-module (TEST and PROD).
-- Deploy the previous code FIRST: the new code reads category_request.module_key.
-- Removes the grants, the two subprocesses, the index and the column. Pharmacovigilance
-- requests go back to the general request views.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DELETE suc
  FROM dbo.subprocess_user_company suc
 INNER JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
 WHERE s.subprocess_url IN (
   N'/process/request-general/pharmacovigilance', N'process/request-general/pharmacovigilance',
   N'/process/request-general/pharmacovigilance/manage', N'process/request-general/pharmacovigilance/manage'
 );

DELETE FROM dbo.subprocess
 WHERE subprocess_url IN (
   N'/process/request-general/pharmacovigilance', N'process/request-general/pharmacovigilance',
   N'/process/request-general/pharmacovigilance/manage', N'process/request-general/pharmacovigilance/manage'
 );

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_category_request_module_key' AND object_id = OBJECT_ID(N'dbo.category_request'))
  EXEC (N'DROP INDEX IX_category_request_module_key ON dbo.category_request;');

IF COL_LENGTH('dbo.category_request', 'module_key') IS NOT NULL
  EXEC (N'ALTER TABLE dbo.category_request DROP COLUMN module_key;');

COMMIT TRANSACTION;
