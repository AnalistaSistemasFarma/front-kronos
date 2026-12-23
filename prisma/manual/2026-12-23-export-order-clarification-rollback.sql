-- Rollback of the export purchase order clarification workflow. Valid on KRONOSDB_PRUEBAS and KRONOSDB.
-- Aborts when requests already exist for the process. Keeps any company access (company_user) added by the forward script.
SET XACT_ABORT ON; SET NOCOUNT ON;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'KRONOSDB') THROW 50201, N'ABORT: unexpected database', 1;
DECLARE @proc INT = (SELECT id FROM dbo.process_category WHERE process = 'Aclaración de la orden de compra - Exportaciones');
IF @proc IS NULL BEGIN PRINT N'Process not found: nothing to roll back.'; RETURN; END
IF EXISTS (SELECT 1 FROM dbo.requests_general WHERE id_process_category = @proc) THROW 50202, N'ABORT: requests already exist for this process', 1;
DECLARE @cat INT = (SELECT id_category_request FROM dbo.process_category WHERE id = @proc);
BEGIN TRAN;
DELETE ut FROM dbo.user_task_request_general ut JOIN dbo.task_process_category t ON t.id = ut.id_task WHERE t.id_process_category = @proc;
DELETE tc FROM dbo.task_condition_option tc JOIN dbo.task_process_category t ON t.id = tc.id_task WHERE t.id_process_category = @proc;
DELETE FROM dbo.task_process_category WHERE id_process_category = @proc;
DELETE uta FROM dbo.user_types_authorization uta JOIN dbo.types_authorization ta ON ta.id = uta.type_authorization WHERE ta.type_authorization LIKE N'Aclaraciones exterior · %';
DELETE FROM dbo.types_authorization WHERE type_authorization LIKE N'Aclaraciones exterior · %';
DELETE FROM dbo.file_process_category WHERE id_process_category = @proc;
DELETE o FROM dbo.process_form_field_option o JOIN dbo.process_form_field f ON f.id = o.id_form_field WHERE f.id_process_category = @proc;
DELETE FROM dbo.process_form_field WHERE id_process_category = @proc;
DELETE FROM dbo.user_process_category_request_general WHERE id_process_category = @proc;
DELETE FROM dbo.process_category WHERE id = @proc;
IF NOT EXISTS (SELECT 1 FROM dbo.process_category WHERE id_category_request = @cat)
BEGIN
  DELETE FROM dbo.user_category_request_general WHERE id_category = @cat;
  DELETE FROM dbo.company_category_request WHERE id_category_request = @cat;
  DELETE FROM dbo.category_request WHERE id = @cat;
END
COMMIT;
PRINT N'Rollback applied.';
