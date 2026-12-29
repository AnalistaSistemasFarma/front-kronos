/*
  ROLLBACK of 2026-12-28-invoice-authorization-types-PROD.sql. Run it together with the previous version of the code.
  "Facturas de mi Departamento" gets its previous name back. "Facturas Asignadas" is deleted only when nobody has it:
  otherwise it stays, and the previous code ignores it.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS') THROW 53503, N'Unexpected database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF NOT EXISTS (SELECT 1 FROM dbo.types_authorization WHERE type_authorization = N'Facturas')
    UPDATE dbo.types_authorization SET type_authorization = N'Facturas' WHERE type_authorization = N'Facturas de mi Departamento';

  DELETE tp
    FROM dbo.types_authorization tp
   WHERE tp.type_authorization = N'Facturas Asignadas'
     AND NOT EXISTS (SELECT 1 FROM dbo.user_types_authorization ut WHERE ut.type_authorization = tp.id);

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
