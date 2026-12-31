-- TEST (KRONOSDB_PRUEBAS). Organization chart of the agents: who reports to whom, and one permission per pair.
-- 1. New table dbo.agent_hierarchy. It gives no permission.
-- 2. A pair can allow every topic: the check CK_agent_talk_permission_all goes away.
-- 3. The open permission for every agent becomes one pair for each connected agent, with the same daily limit. The general row goes away.
--    The agent that had it becomes the boss of those agents. An agent that arrives later has no pair until a person adds it.
-- A blocked pair stays blocked. A pair with an end keeps its end. A second run changes nothing.
-- ORDER: before the code. The code without this script answers that the chart is not installed, and the general permission opens nothing.
-- ROLLBACK: first the code, then 2026-12-31-agent-org-chart-rollback.sql.

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_talk_permission', N'U') IS NULL OR OBJECT_ID(N'dbo.agent_talk_log', N'U') IS NULL OR OBJECT_ID(N'dbo.agent_talk_presence', N'U') IS NULL
    THROW 51001, N'Run 2026-12-30-agent-talks first', 1;
  BEGIN TRANSACTION;

  DECLARE @actor NVARCHAR(255) = N'agent-org-chart';

  IF OBJECT_ID(N'dbo.agent_hierarchy', N'U') IS NULL
    CREATE TABLE dbo.agent_hierarchy (
      id_agent INT NOT NULL CONSTRAINT PK_agent_hierarchy PRIMARY KEY CONSTRAINT FK_agent_hierarchy_agent REFERENCES dbo.agent (id_agent),
      id_boss INT NULL CONSTRAINT FK_agent_hierarchy_boss REFERENCES dbo.agent (id_agent),
      changed_by NVARCHAR(255) NOT NULL,
      changed_at DATETIME2(3) NOT NULL CONSTRAINT DF_agent_hierarchy_changed_at DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT CK_agent_hierarchy_boss CHECK (id_boss <> id_agent)
    );

  IF OBJECT_ID(N'dbo.CK_agent_talk_permission_all', N'C') IS NOT NULL
    ALTER TABLE dbo.agent_talk_permission DROP CONSTRAINT CK_agent_talk_permission_all;

  DECLARE @general TABLE (id_from INT PRIMARY KEY, max_per_day INT NOT NULL, topics_json NVARCHAR(2000) NOT NULL);
  INSERT INTO @general (id_from, max_per_day, topics_json)
    SELECT id_from, max_per_day, topics_json FROM dbo.agent_talk_permission WITH (UPDLOCK, HOLDLOCK)
    WHERE id_to IS NULL AND is_blocked = 0 AND all_topics = 1 AND ends_at IS NULL;
  -- With two of them nobody can tell who is the boss.
  IF (SELECT COUNT(*) FROM @general) > 1 THROW 51002, N'More than one general permission is open', 1;

  DECLARE @pair TABLE (id_from INT, id_to INT, max_per_day INT NOT NULL, PRIMARY KEY (id_from, id_to));
  INSERT INTO @pair (id_from, id_to, max_per_day)
    SELECT g.id_from, p.id_agent, g.max_per_day FROM @general g
    JOIN dbo.agent_talk_presence p ON p.id_agent <> g.id_from
    JOIN dbo.agent a ON a.id_agent = p.id_agent AND a.is_active = 1;

  -- History first: it needs the rows as they were.
  INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by)
    SELECT n.id_from, n.id_to,
      CASE WHEN o.id_permission IS NULL THEN NULL ELSE CONCAT(N'{"blocked":false,"allTopics":', CASE WHEN o.all_topics = 1 THEN N'true' ELSE N'false' END, N',"topics":', o.topics_json, N',"maxPerDay":', o.max_per_day,
        N',"endsAt":', CASE WHEN o.ends_at IS NULL THEN N'null' ELSE CONCAT(N'"', CONVERT(VARCHAR(23), o.ends_at, 126), N'Z"') END, N'}') END,
      CONCAT(N'{"blocked":false,"allTopics":true,"topics":', COALESCE(o.topics_json, N'[]'), N',"maxPerDay":', n.max_per_day,
        N',"endsAt":', CASE WHEN o.ends_at IS NULL THEN N'null' ELSE CONCAT(N'"', CONVERT(VARCHAR(23), o.ends_at, 126), N'Z"') END, N'}'),
      NULL, @actor
    FROM @pair n LEFT JOIN dbo.agent_talk_permission o ON o.id_from = n.id_from AND o.id_to = n.id_to
    WHERE o.id_permission IS NULL OR o.is_blocked = 0;

  UPDATE o SET all_topics = 1, max_per_day = n.max_per_day, changed_by = @actor, changed_at = SYSUTCDATETIME()
    FROM dbo.agent_talk_permission o JOIN @pair n ON n.id_from = o.id_from AND n.id_to = o.id_to WHERE o.is_blocked = 0;

  INSERT INTO dbo.agent_talk_permission (id_from, id_to, is_blocked, all_topics, topics_json, max_per_day, ends_at, changed_by)
    SELECT n.id_from, n.id_to, 0, 1, N'[]', n.max_per_day, NULL, @actor FROM @pair n
    WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_talk_permission o WHERE o.id_from = n.id_from AND o.id_to = n.id_to);

  INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by)
    SELECT id_from, NULL, CONCAT(N'{"idTo":null,"blocked":false,"allTopics":true,"topics":', topics_json, N',"maxPerDay":', max_per_day, N',"endsAt":null}'),
      CONCAT(N'{"blocked":false,"allTopics":false,"topics":[],"maxPerDay":', max_per_day, N',"endsAt":null}'), NULL, @actor FROM @general;
  DELETE o FROM dbo.agent_talk_permission o JOIN @general g ON g.id_from = o.id_from WHERE o.id_to IS NULL;

  -- The table can be new in this batch, so these statements compile later.
  DECLARE @boss INT = (SELECT id_from FROM @general);
  IF @boss IS NOT NULL
    EXEC sys.sp_executesql N'
      DECLARE @new TABLE (id_agent INT PRIMARY KEY);
      INSERT INTO dbo.agent_hierarchy (id_agent, id_boss, changed_by) OUTPUT inserted.id_agent INTO @new
        SELECT p.id_agent, @boss, @actor FROM dbo.agent_talk_presence p JOIN dbo.agent a ON a.id_agent = p.id_agent AND a.is_active = 1
        WHERE p.id_agent <> @boss AND NOT EXISTS (SELECT 1 FROM dbo.agent_hierarchy h WHERE h.id_agent IN (p.id_agent, @boss));
      INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by)
        SELECT n.id_agent, @boss, N''{"kind":"boss","boss":null}'', CONCAT(N''{"kind":"boss","boss":"'', STRING_ESCAPE(b.code, ''json''), N''"}''), NULL, @actor
        FROM @new n JOIN dbo.agent b ON b.id_agent = @boss;', N'@boss INT, @actor NVARCHAR(255)', @boss, @actor;

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_hierarchy')) <> 4
     OR OBJECT_ID(N'dbo.CK_agent_talk_permission_all', N'C') IS NOT NULL
     OR EXISTS (SELECT 1 FROM dbo.agent_talk_permission WHERE id_to IS NULL AND is_blocked = 0 AND all_topics = 1 AND ends_at IS NULL)
     OR EXISTS (SELECT 1 FROM @pair n WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_talk_permission o WHERE o.id_from = n.id_from AND o.id_to = n.id_to AND (o.is_blocked = 1 OR (o.all_topics = 1 AND o.max_per_day = n.max_per_day))))
    THROW 51003, N'The organization chart does not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, f.code AS [from], t.code AS [to], p.is_blocked, p.all_topics, p.max_per_day, p.ends_at
FROM dbo.agent_talk_permission p JOIN dbo.agent f ON f.id_agent = p.id_from LEFT JOIN dbo.agent t ON t.id_agent = p.id_to ORDER BY f.code, t.code;
EXEC (N'SELECT a.code AS agent, b.code AS boss FROM dbo.agent_hierarchy h JOIN dbo.agent a ON a.id_agent = h.id_agent LEFT JOIN dbo.agent b ON b.id_agent = h.id_boss ORDER BY a.code');
