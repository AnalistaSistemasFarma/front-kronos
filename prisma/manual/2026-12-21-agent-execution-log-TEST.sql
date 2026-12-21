-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Agent steps in the workflow execution history (project 62):
--   * step_kind 'agent' allowed in dbo.workflow_execution_log.
--   * agent_code: code of the AI agent that ran the step.
--   * detail_json: full detail of the step (inputs, outputs, decisions and reasons).
--   * api_permission kronos_log_agent_decision (MCP write tool).
-- Additive and idempotent. Rollback: 2026-12-21-agent-execution-log-rollback.sql

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' BEGIN RAISERROR(N'Wrong database: run this script on KRONOSDB_PRUEBAS', 16, 1); RETURN; END
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.workflow_execution_log', N'agent_code') IS NULL
  ALTER TABLE dbo.workflow_execution_log ADD agent_code NVARCHAR(50) NULL;

IF COL_LENGTH(N'dbo.workflow_execution_log', N'detail_json') IS NULL
  ALTER TABLE dbo.workflow_execution_log ADD detail_json NVARCHAR(MAX) NULL;

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_workflow_execution_log_kind'
           AND parent_object_id = OBJECT_ID(N'dbo.workflow_execution_log')
           AND definition NOT LIKE N'%agent%')
BEGIN
  ALTER TABLE dbo.workflow_execution_log DROP CONSTRAINT CK_workflow_execution_log_kind;
  ALTER TABLE dbo.workflow_execution_log ADD CONSTRAINT CK_workflow_execution_log_kind
    CHECK (step_kind IN (N'human', N'sap', N'external', N'system', N'agent'));
END

IF NOT EXISTS (SELECT 1 FROM dbo.api_permission WHERE code = N'kronos_log_agent_decision')
  INSERT INTO dbo.api_permission (code, [system], group_label, label, description, active, display_order, access_kind)
  VALUES (N'kronos_log_agent_decision', N'synerlink', N'Gestionar solicitudes', N'Registrar decisiones del agente',
          N'Registra en el historial de ejecución de la solicitud lo que el agente leyó, lo que obtuvo y lo que decidió.',
          1, 325, N'escritura');

COMMIT TRANSACTION;

SELECT COL_LENGTH(N'dbo.workflow_execution_log', N'agent_code') AS agent_code_len,
       COL_LENGTH(N'dbo.workflow_execution_log', N'detail_json') AS detail_json_len,
       (SELECT definition FROM sys.check_constraints WHERE name = N'CK_workflow_execution_log_kind') AS kind_check,
       (SELECT COUNT(*) FROM dbo.api_permission WHERE code = N'kronos_log_agent_decision') AS permission_rows;
