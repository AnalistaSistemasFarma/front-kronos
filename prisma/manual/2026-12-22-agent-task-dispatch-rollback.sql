-- Rollback of the agent task dispatch. Turn the global switch off and wait 30 s first.
-- Removes only the queue and its settings; requests, tasks and chat messages stay.
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
SET NOCOUNT ON;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB') THROW 51000, 'Wrong database for this script.', 1;
IF EXISTS (SELECT 1 FROM dbo.agent_task_dispatch_setting WHERE enabled = 1) THROW 51004, 'Turn the global switch off first.', 1;
BEGIN TRANSACTION;
DROP TABLE dbo.agent_task_dispatch;
DROP TABLE dbo.agent_task_dispatch_process;
DROP TABLE dbo.agent_task_dispatch_agent;
DROP TABLE dbo.agent_task_dispatch_setting;
IF EXISTS (SELECT 1 FROM sys.tables WHERE name LIKE N'agent[_]task[_]dispatch%') THROW 51005, 'Validation failed: tables remain.', 1;
COMMIT TRANSACTION;
SELECT N'rolled back' AS result;
