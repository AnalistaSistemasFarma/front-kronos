/*
  "Actualización de lista de precios" stays created but INACTIVE in production until its test plan
  (LP-01 to LP-17) is closed (Nicolás Rivera, 2026-12-09). The pointers in dbo.sales_company_config stay,
  so it only needs active = 1 to be used.
  Reversal: the same UPDATE with active = 1.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
IF DB_NAME() <> N'KRONOSDB' THROW 51660, N'Unexpected database. Nothing was changed.', 1;

SELECT N'BEFORE' AS moment, p.id, p.process, p.active,
       (SELECT COUNT(*) FROM dbo.process_category_request_general r WHERE r.id_process_category = p.id) AS requests
FROM dbo.process_category p WHERE p.id IN (401, 402, 403, 406, 408, 410, 413);

BEGIN TRAN;
UPDATE dbo.process_category SET active = 0
WHERE id IN (401, 402, 403, 406, 408, 410, 413) AND process = N'Actualización de lista de precios';
COMMIT TRAN;

SELECT N'AFTER' AS moment, p.id, p.process, p.active FROM dbo.process_category p WHERE p.id IN (401, 402, 403, 406, 408, 410, 413);
