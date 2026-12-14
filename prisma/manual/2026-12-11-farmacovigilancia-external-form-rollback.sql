-- Rollback for farmacovigilancia external form seed (TEST or PROD).
-- Removes only the web PV process created by the seed (by name), its fields/tasks/links.
-- If requests already use it, it only closes the form (inactive, not external) and keeps the history.
-- Does NOT delete the Portal Externo system user (shared).
-- Does NOT delete the Farmacovigilancia category if other processes use it.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DECLARE @processName NVARCHAR(200) = N'Reporte de Evento Adverso (web)';

DECLARE @proc INT = (
  SELECT TOP 1 pc.id
  FROM dbo.process_category pc
  INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
  WHERE pc.process = @processName AND cr.category = N'Farmacovigilancia'
  ORDER BY pc.id
);

DECLARE @hasRequests BIT = CASE
  WHEN @proc IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.requests_general WHERE id_process_category = @proc) THEN 1
  ELSE 0
END;

IF @proc IS NOT NULL AND @hasRequests = 1
BEGIN
  -- Requests already exist: keep fields, options and tasks so their history stays
  -- readable. Only close the public form.
  UPDATE dbo.process_category SET active = 0, is_external = 0 WHERE id = @proc;
END
ELSE IF @proc IS NOT NULL
BEGIN
  DELETE fco
  FROM dbo.field_condition_option fco
  INNER JOIN dbo.process_form_field f ON f.id = fco.id_form_field
  WHERE f.id_process_category = @proc;

  DELETE o
  FROM dbo.process_form_field_option o
  INNER JOIN dbo.process_form_field f ON f.id = o.id_form_field
  WHERE f.id_process_category = @proc;

  DELETE FROM dbo.process_form_field WHERE id_process_category = @proc;

  DELETE ut
  FROM dbo.user_task_request_general ut
  INNER JOIN dbo.task_process_category t ON t.id = ut.id_task
  WHERE t.id_process_category = @proc;

  DELETE FROM dbo.task_process_category WHERE id_process_category = @proc;

  DELETE FROM dbo.user_process_category_request_general WHERE id_process_category = @proc;

  DELETE FROM dbo.process_category WHERE id = @proc;
END

-- Validation: the process must be gone, or closed (inactive and not external).
IF @proc IS NOT NULL AND (
  (@hasRequests = 0 AND EXISTS (SELECT 1 FROM dbo.process_category WHERE id = @proc))
  OR (@hasRequests = 1 AND EXISTS (
    SELECT 1 FROM dbo.process_category WHERE id = @proc AND (active = 1 OR is_external = 1)
  ))
)
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53134, N'Validation failed: pharmacovigilance external form rollback incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT @proc AS rolled_back_process_id, @hasRequests AS kept_for_history;
