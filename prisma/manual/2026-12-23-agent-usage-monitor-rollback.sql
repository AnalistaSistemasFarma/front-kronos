/*
  ROLLBACK - Monitor del sistema: tab "Agentes" (2026-12-23-agent-usage-monitor-*.sql).
  Drops the 5 agent_usage tables WITH THEIR ROWS. They hold metrics only (no business data).
  First stop the collectors (launchctl bootout) or remove AGENT_USAGE_INGEST_KEYS from the .env.
  GUARD: only KRONOSDB, KRONOSDB_PRUEBAS or the CI database. Idempotent. Single batch, XACT_ABORT ON,
  LOCK_TIMEOUT 5000, validation with ROLLBACK + THROW, COMMIT.
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53232, N'Unexpected database for this rollback.', 1;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

DROP TABLE IF EXISTS dbo.agent_usage_sample, dbo.agent_usage_sample_day, dbo.agent_usage_hour, dbo.agent_usage_day, dbo.agent_usage_collector;

IF EXISTS (SELECT 1 FROM sys.tables WHERE name IN (N'agent_usage_sample', N'agent_usage_sample_day', N'agent_usage_hour',
             N'agent_usage_day', N'agent_usage_collector'))
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53233, N'Validation failed: agent_usage tables still exist. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], 0 AS agent_usage_tables_left;
