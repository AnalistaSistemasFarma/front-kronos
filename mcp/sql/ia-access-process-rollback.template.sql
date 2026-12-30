/* Way back of proceso-conectores-ia.template.sql: deletes 1 process, 1 owner, 3 tasks and 3 assignees.
   It refuses if any other row uses the process or its tasks. It keeps the category and the authorization
   type, because other processes may use them. Single batch: do not add GO.
   Replace {{EXPECTED_DB}}, {{COMPANY_NAME}} and {{ID_PROCESS}} (the id that the creation script returned).
   PRODUCTION: only with explicit authorization. */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

BEGIN TRY
  IF DB_NAME() <> N'{{EXPECTED_DB}}'
    THROW 50001, 'Wrong database. Nothing was changed.', 1;

  DECLARE @process_name varchar(1000) = 'Solicitud de conectores para agentes IA';
  DECLARE @id_process int = {{ID_PROCESS}}, @matches int, @used int, @sql nvarchar(max) = N'';
  DECLARE @assignees int, @tasks int, @owners int, @processes int;
  DECLARE @t TABLE (id int PRIMARY KEY);

  BEGIN TRANSACTION;

  SELECT @matches = COUNT(*)
    FROM process_category pc WITH (UPDLOCK, HOLDLOCK)
    JOIN company_category_request ccr ON ccr.id_category_request = pc.id_category_request
    JOIN company c ON c.id_company = ccr.id_company
   WHERE pc.id = @id_process AND UPPER(LTRIM(RTRIM(c.company))) = UPPER(N'{{COMPANY_NAME}}')
     AND LTRIM(RTRIM(pc.process)) = @process_name;
  IF @matches <> 1 THROW 50002, 'That id is not the connector process of the company. Nothing was changed.', 1;

  INSERT INTO @t SELECT id FROM task_process_category WITH (UPDLOCK, HOLDLOCK) WHERE id_process_category = @id_process;
  IF (SELECT COUNT(*) FROM @t) <> 3 THROW 50003, 'The process does not have exactly 3 tasks. Nothing was changed.', 1;

  -- Every live table with a process column, except the ones this script deletes and old copies.
  SELECT @sql = @sql + N' + (SELECT COUNT(*) FROM ' + QUOTENAME(s.name) + N'.' + QUOTENAME(o.name)
              + N' WHERE ' + QUOTENAME(c.name) + N' = @p)'
    FROM sys.columns c JOIN sys.tables o ON o.object_id = c.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
   WHERE (c.name LIKE N'id[_]process[_]category%' OR c.name = N'id_linked_process')
     AND NOT (c.name = N'id_process_category' AND o.name IN (N'task_process_category', N'user_process_category_request_general'))
     AND o.name NOT LIKE N'bk[_]%' AND o.name NOT LIKE N'%[_]bak[_]%';
  SET @sql = N'SELECT @n = 0' + @sql;
  EXEC sp_executesql @sql, N'@p int, @n int OUTPUT', @p = @id_process, @n = @used OUTPUT;
  IF @used IS NULL OR @used <> 0 THROW 50004, 'Requests or settings already use this process. Nothing was changed.', 1;

  -- Every table with a foreign key to the task definition, except the assignees.
  SET @sql = N'';
  SELECT @sql = @sql + N' + (SELECT COUNT(*) FROM ' + QUOTENAME(OBJECT_SCHEMA_NAME(k.parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(k.parent_object_id))
              + N' WHERE ' + QUOTENAME(COL_NAME(k.parent_object_id, k.parent_column_id))
              + N' IN (SELECT id FROM task_process_category WHERE id_process_category = @p))'
    FROM sys.foreign_key_columns k
   WHERE k.referenced_object_id = OBJECT_ID(N'dbo.task_process_category')
     AND k.parent_object_id <> OBJECT_ID(N'dbo.user_task_request_general');
  SET @sql = N'SELECT @n = 0' + @sql;
  SET @used = NULL;
  EXEC sp_executesql @sql, N'@p int, @n int OUTPUT', @p = @id_process, @n = @used OUTPUT;
  IF @used IS NULL OR @used <> 0 THROW 50005, 'Requests or settings already use these tasks. Nothing was changed.', 1;

  DELETE FROM user_task_request_general WHERE id_task IN (SELECT id FROM @t);
  SET @assignees = @@ROWCOUNT;
  DELETE FROM task_process_category WHERE id IN (SELECT id FROM @t);
  SET @tasks = @@ROWCOUNT;
  DELETE FROM user_process_category_request_general WHERE id_process_category = @id_process;
  SET @owners = @@ROWCOUNT;
  DELETE FROM process_category WHERE id = @id_process;
  SET @processes = @@ROWCOUNT;
  IF @assignees <> 3 OR @tasks <> 3 OR @owners <> 1 OR @processes <> 1
    THROW 50006, 'Validation failed. Everything is rolled back.', 1;

  COMMIT TRANSACTION;
  SELECT 'removed' AS result, @id_process AS id_process_category;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
