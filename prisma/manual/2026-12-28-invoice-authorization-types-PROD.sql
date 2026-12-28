/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs the explicit authorization of the owner.
  Splits the supplier invoice authorization in two types:
    - Facturas de mi Departamento: every invoice of the department (the previous type "Facturas", renamed,
      so the people who have it keep the same access).
    - Facturas Asignadas: only the invoices assigned to the person (new, nobody has it yet).
  The testing database already has both types.
  Run together with the deploy: the previous code looks for "Facturas" and the new code for these two names.
  Idempotent, no DDL. Rollback: 2026-12-28-invoice-authorization-types-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB') THROW 53501, N'Unexpected database.', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF NOT EXISTS (SELECT 1 FROM dbo.types_authorization WHERE type_authorization = N'Facturas de mi Departamento')
  BEGIN
    UPDATE dbo.types_authorization SET type_authorization = N'Facturas de mi Departamento' WHERE type_authorization = N'Facturas';
    IF @@ROWCOUNT = 0
      INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Facturas de mi Departamento');
  END;

  IF NOT EXISTS (SELECT 1 FROM dbo.types_authorization WHERE type_authorization = N'Facturas Asignadas')
    INSERT INTO dbo.types_authorization (type_authorization) VALUES (N'Facturas Asignadas');

  IF (SELECT COUNT(*) FROM dbo.types_authorization WHERE type_authorization IN (N'Facturas de mi Departamento', N'Facturas Asignadas')) <> 2
     OR EXISTS (SELECT 1 FROM dbo.types_authorization WHERE type_authorization = N'Facturas')
    THROW 53502, N'Unexpected invoice authorization types. Nothing was changed.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT tp.id, tp.type_authorization, COUNT(ut.id) AS people
  FROM dbo.types_authorization tp
  LEFT JOIN dbo.user_types_authorization ut ON ut.type_authorization = tp.id
 WHERE tp.type_authorization IN (N'Facturas de mi Departamento', N'Facturas Asignadas')
 GROUP BY tp.id, tp.type_authorization;
