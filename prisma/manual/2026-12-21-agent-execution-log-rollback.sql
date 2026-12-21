-- ROLLBACK of 2026-12-21-agent-execution-log (TEST or PROD).
-- Removes agent steps (step_kind 'agent') WITH THEIR DATA, the two columns and the permission.
-- Run only if the release is reverted. Review the count first.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') BEGIN RAISERROR(N'Wrong database', 16, 1); RETURN; END

SELECT COUNT(*) AS agent_steps_to_delete FROM dbo.workflow_execution_log WHERE step_kind = N'agent';

BEGIN TRANSACTION;

DELETE FROM dbo.workflow_execution_log WHERE step_kind = N'agent';

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_workflow_execution_log_kind')
  ALTER TABLE dbo.workflow_execution_log DROP CONSTRAINT CK_workflow_execution_log_kind;
ALTER TABLE dbo.workflow_execution_log ADD CONSTRAINT CK_workflow_execution_log_kind
  CHECK (step_kind IN (N'human', N'sap', N'external', N'system'));

IF COL_LENGTH(N'dbo.workflow_execution_log', N'detail_json') IS NOT NULL
  ALTER TABLE dbo.workflow_execution_log DROP COLUMN detail_json;
IF COL_LENGTH(N'dbo.workflow_execution_log', N'agent_code') IS NOT NULL
  ALTER TABLE dbo.workflow_execution_log DROP COLUMN agent_code;

DELETE FROM dbo.api_client_permission WHERE permission_code = N'kronos_log_agent_decision';
DELETE FROM dbo.api_permission WHERE code = N'kronos_log_agent_decision';

COMMIT TRANSACTION;
