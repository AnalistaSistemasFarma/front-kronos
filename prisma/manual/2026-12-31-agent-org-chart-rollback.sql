-- ROLLBACK of 2026-12-31-agent-org-chart. TEST only (KRONOSDB_PRUEBAS).
-- Go back to the previous code first. This script runs before 2026-12-30-agent-talks-rollback.sql.
-- It gives back the general permission that the first script removed. A blocked pair stays blocked.
-- Any other pair with every topic closes, because the previous version has no such pair. The hierarchy is deleted; its changes stay in agent_talk_log.
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_talk_permission', N'U') IS NULL THROW 51001, N'agent_talk_permission is missing', 1;
  BEGIN TRANSACTION;

  DECLARE @actor NVARCHAR(255) = N'agent-org-chart-rollback';

  -- Only the last record of the first script, and only when nobody saved another general permission after it.
  DECLARE @general TABLE (id_from INT PRIMARY KEY, before_json NVARCHAR(3000) NOT NULL);
  INSERT INTO @general (id_from, before_json)
    SELECT l.id_from, l.before_json FROM dbo.agent_talk_log l
    WHERE OBJECT_ID(N'dbo.agent_hierarchy', N'U') IS NOT NULL AND l.id_to IS NULL AND l.changed_by = N'agent-org-chart' AND l.before_json IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.agent_talk_log n WHERE n.id_from = l.id_from AND n.id_to IS NULL AND n.id_log > l.id_log AND JSON_VALUE(n.after_json, '$.kind') IS NULL)
      AND NOT EXISTS (SELECT 1 FROM dbo.agent_talk_permission p WHERE p.id_from = l.id_from AND p.id_to IS NULL);

  INSERT INTO dbo.agent_talk_permission (id_from, id_to, is_blocked, all_topics, topics_json, max_per_day, ends_at, changed_by)
    SELECT id_from, NULL, 0, 1, JSON_QUERY(before_json, '$.topics'), CONVERT(INT, JSON_VALUE(before_json, '$.maxPerDay')), NULL, @actor FROM @general;
  INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by)
    SELECT id_from, NULL, NULL, before_json, NULL, @actor FROM @general;

  DELETE FROM dbo.agent_talk_permission WHERE id_to IS NOT NULL AND all_topics = 1 AND is_blocked = 0 AND topics_json = N'[]';
  UPDATE dbo.agent_talk_permission SET all_topics = 0, changed_by = @actor, changed_at = SYSUTCDATETIME() WHERE id_to IS NOT NULL AND all_topics = 1;

  IF OBJECT_ID(N'dbo.CK_agent_talk_permission_all', N'C') IS NULL
    ALTER TABLE dbo.agent_talk_permission WITH CHECK ADD CONSTRAINT CK_agent_talk_permission_all CHECK (all_topics = 0 OR id_to IS NULL);
  DROP TABLE IF EXISTS dbo.agent_hierarchy;

  IF OBJECT_ID(N'dbo.agent_hierarchy', N'U') IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_agent_talk_permission_all' AND is_not_trusted = 0)
     OR (SELECT COUNT(*) FROM dbo.agent_talk_permission p JOIN @general g ON g.id_from = p.id_from WHERE p.id_to IS NULL AND p.is_blocked = 0 AND p.all_topics = 1) <> (SELECT COUNT(*) FROM @general)
    THROW 51003, N'The rollback did not reach the expected shape', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, f.code AS [from], t.code AS [to], p.is_blocked, p.all_topics, p.max_per_day, p.ends_at
FROM dbo.agent_talk_permission p JOIN dbo.agent f ON f.id_agent = p.id_from LEFT JOIN dbo.agent t ON t.id_agent = p.id_to ORDER BY f.code, t.code;
