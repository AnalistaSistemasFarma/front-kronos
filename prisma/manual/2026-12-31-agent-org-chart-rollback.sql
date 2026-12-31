-- ROLLBACK of 2026-12-31-agent-org-chart. TEST only (KRONOSDB_PRUEBAS).
-- ORDER: first the previous code, then this script, and only then 2026-12-30-agent-talks-rollback.sql.
--
-- RESULT: this script never opens more than what is open just before it.
-- 1. The general permission does NOT come back. An open row for every agent also closes.
-- 2. A pair with every topic closes (blocked), because the previous version has no such pair. Its topics and its end stay in the row.
-- 3. A pair with chosen topics stays as it is: narrowed, ended, expired or blocked.
-- 4. The daily limit that a pair had before the first script comes back only when it is known, nobody changed it later, and it does not make an open pair wider.
-- 5. The hierarchy goes away. Every change of a permission or of a boss has a row in agent_talk_log.
-- A second run changes nothing.
--
-- BY HAND, only if a person decides to give the general permission again, with the previous code already running:
-- 1. The agent must be in the variable AGENT_TALKS_GENERAL.
-- 2. In Chat > Controles > Preguntas entre agentes > Permisos, an editor uses "Agregar permiso" and "Todos los agentes".
-- 3. A blocked pair wins over the general permission. The editor opens each pair one by one.
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.agent_talk_permission', N'U') IS NULL OR OBJECT_ID(N'dbo.agent_talk_log', N'U') IS NULL THROW 51001, N'agent_talk_permission or agent_talk_log is missing', 1;
  BEGIN TRANSACTION;

  DECLARE @actor NVARCHAR(255) = N'agent-org-chart-rollback';
  DECLARE @before TABLE (id_permission INT PRIMARY KEY, id_from INT NOT NULL, id_to INT NULL, is_blocked BIT NOT NULL, all_topics BIT NOT NULL, topics_json NVARCHAR(2000) NOT NULL, max_per_day INT NOT NULL, ends_at DATETIME2(3) NULL);
  INSERT INTO @before (id_permission, id_from, id_to, is_blocked, all_topics, topics_json, max_per_day, ends_at)
    SELECT id_permission, id_from, id_to, is_blocked, all_topics, topics_json, max_per_day, ends_at FROM dbo.agent_talk_permission WITH (UPDLOCK, HOLDLOCK);

  -- The limit of a pair before the first script, from the last record of that script. Without the hierarchy table this script already ran.
  DECLARE @limit TABLE (id_from INT, id_to INT, old_limit INT NULL, new_limit INT NULL, PRIMARY KEY (id_from, id_to));
  IF OBJECT_ID(N'dbo.agent_hierarchy', N'U') IS NOT NULL
    INSERT INTO @limit (id_from, id_to, old_limit, new_limit)
      SELECT l.id_from, l.id_to, TRY_CONVERT(INT, JSON_VALUE(l.before_json, '$.maxPerDay')), TRY_CONVERT(INT, JSON_VALUE(l.after_json, '$.maxPerDay')) FROM dbo.agent_talk_log l
      WHERE l.changed_by = N'agent-org-chart' AND l.id_to IS NOT NULL AND JSON_VALUE(l.after_json, '$.kind') IS NULL
        AND NOT EXISTS (SELECT 1 FROM dbo.agent_talk_log n WHERE n.id_from = l.id_from AND n.id_to = l.id_to AND n.changed_by = l.changed_by AND n.id_log > l.id_log AND JSON_VALUE(n.after_json, '$.kind') IS NULL);

  -- What each row must be. Only the rows that are different change.
  DECLARE @next TABLE (id_permission INT PRIMARY KEY, is_blocked BIT NOT NULL, all_topics BIT NOT NULL, topics_json NVARCHAR(2000) NOT NULL, max_per_day INT NOT NULL);
  INSERT INTO @next (id_permission, is_blocked, all_topics, topics_json, max_per_day)
    SELECT b.id_permission, c.is_blocked, c.all_topics, c.topics_json, c.max_per_day
    FROM @before b
    LEFT JOIN @limit l ON l.id_from = b.id_from AND l.id_to = b.id_to AND l.new_limit = b.max_per_day AND l.old_limit BETWEEN 1 AND 1000
    CROSS APPLY (SELECT
      CASE WHEN b.id_to IS NOT NULL AND b.all_topics = 1 THEN 1 ELSE b.is_blocked END AS is_blocked,
      CASE WHEN b.id_to IS NOT NULL OR b.is_blocked = 0 THEN 0 ELSE b.all_topics END AS all_topics,
      CASE WHEN b.id_to IS NULL AND b.is_blocked = 0 THEN N'[]' ELSE b.topics_json END AS topics_json,
      CASE WHEN l.old_limit < b.max_per_day OR (l.old_limit IS NOT NULL AND (b.is_blocked = 1 OR b.all_topics = 1)) THEN l.old_limit ELSE b.max_per_day END AS max_per_day) c
    WHERE c.is_blocked <> b.is_blocked OR c.all_topics <> b.all_topics OR c.topics_json <> b.topics_json OR c.max_per_day <> b.max_per_day;

  UPDATE p SET is_blocked = n.is_blocked, all_topics = n.all_topics, topics_json = n.topics_json, max_per_day = n.max_per_day, changed_by = @actor, changed_at = SYSUTCDATETIME()
    FROM dbo.agent_talk_permission p JOIN @next n ON n.id_permission = p.id_permission;

  DECLARE @logged INT;
  INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by)
    SELECT b.id_from, b.id_to,
      CONCAT(N'{"blocked":', CASE WHEN b.is_blocked = 1 THEN N'true' ELSE N'false' END, N',"allTopics":', CASE WHEN b.all_topics = 1 THEN N'true' ELSE N'false' END, N',"topics":', b.topics_json,
        N',"maxPerDay":', b.max_per_day, N',"endsAt":', CASE WHEN b.ends_at IS NULL THEN N'null' ELSE CONCAT(N'"', CONVERT(VARCHAR(23), b.ends_at, 126), N'Z"') END, N'}'),
      CONCAT(N'{"blocked":', CASE WHEN p.is_blocked = 1 THEN N'true' ELSE N'false' END, N',"allTopics":', CASE WHEN p.all_topics = 1 THEN N'true' ELSE N'false' END, N',"topics":', p.topics_json,
        N',"maxPerDay":', p.max_per_day, N',"endsAt":', CASE WHEN p.ends_at IS NULL THEN N'null' ELSE CONCAT(N'"', CONVERT(VARCHAR(23), p.ends_at, 126), N'Z"') END, N'}'),
      NULL, @actor
    FROM @next n JOIN @before b ON b.id_permission = n.id_permission JOIN dbo.agent_talk_permission p ON p.id_permission = n.id_permission;
  SET @logged = @@ROWCOUNT;

  -- The table can be missing, so this statement compiles only when it is there.
  IF OBJECT_ID(N'dbo.agent_hierarchy', N'U') IS NOT NULL
    EXEC sys.sp_executesql N'
      INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by)
        SELECT h.id_agent, NULL, CONCAT(N''{"kind":"boss","boss":"'', STRING_ESCAPE(b.code, ''json''), N''"}''), N''{"kind":"boss","boss":null}'', NULL, @actor
        FROM dbo.agent_hierarchy h JOIN dbo.agent b ON b.id_agent = h.id_boss;', N'@actor NVARCHAR(255)', @actor;
  DROP TABLE IF EXISTS dbo.agent_hierarchy;

  IF OBJECT_ID(N'dbo.CK_agent_talk_permission_all', N'C') IS NULL
    ALTER TABLE dbo.agent_talk_permission WITH CHECK ADD CONSTRAINT CK_agent_talk_permission_all CHECK (all_topics = 0 OR id_to IS NULL);

  -- No row is new, no row is missing, and no row is wider than before.
  IF OBJECT_ID(N'dbo.agent_hierarchy', N'U') IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_agent_talk_permission_all' AND is_not_trusted = 0)
     OR @logged <> (SELECT COUNT(*) FROM @next)
     OR (SELECT COUNT(*) FROM dbo.agent_talk_permission) <> (SELECT COUNT(*) FROM @before)
     OR EXISTS (SELECT 1 FROM dbo.agent_talk_permission WHERE id_to IS NULL AND is_blocked = 0 AND (all_topics = 1 OR topics_json <> N'[]'))
     OR EXISTS (SELECT 1 FROM dbo.agent_talk_permission p LEFT JOIN @before b ON b.id_permission = p.id_permission AND b.id_from = p.id_from AND (b.id_to = p.id_to OR (b.id_to IS NULL AND p.id_to IS NULL))
       WHERE b.id_permission IS NULL
         OR (p.is_blocked = 0 AND (b.is_blocked = 1 OR p.all_topics > b.all_topics OR p.max_per_day > b.max_per_day OR (p.topics_json <> b.topics_json AND p.topics_json <> N'[]')
           OR (b.ends_at IS NOT NULL AND (p.ends_at IS NULL OR p.ends_at > b.ends_at)))))
    THROW 51003, N'The rollback did not reach the expected shape', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, f.code AS [from], t.code AS [to], p.is_blocked, p.all_topics, p.topics_json, p.max_per_day, p.ends_at
FROM dbo.agent_talk_permission p JOIN dbo.agent f ON f.id_agent = p.id_from LEFT JOIN dbo.agent t ON t.id_agent = p.id_to ORDER BY f.code, t.code;
