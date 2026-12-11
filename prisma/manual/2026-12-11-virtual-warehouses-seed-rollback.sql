/*
  SEED ROLLBACK — Virtual warehouses (2026-12-11). Removes the Tocancipá warehouse (zones, racks, routes and
  plans by cascade), the grants and the subprocess «Bodegas virtuales». Keeps the tables.
  DATABASE: KRONOSDB_PRUEBAS, kronos_ci or KRONOSDB.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53331, N'Unexpected database for the virtual warehouses seed rollback.', 1;
IF OBJECT_ID(N'dbo.warehouse', N'U') IS NULL
  THROW 53332, N'The virtual warehouse tables do not exist.', 1;

DECLARE @company INT = (SELECT TOP 1 id_company FROM dbo.company WHERE LTRIM(RTRIM(company)) = N'UNIDOSSIS' ORDER BY id_company);

BEGIN TRANSACTION;

DELETE FROM dbo.warehouse WHERE id_company = @company AND code = N'TOC-43A';
DELETE suc FROM dbo.subprocess_user_company suc
  JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
 WHERE s.subprocess_url = N'/process/virtual-warehouses';
DELETE FROM dbo.subprocess WHERE subprocess_url = N'/process/virtual-warehouses';

DECLARE @left INT = (SELECT COUNT(*) FROM dbo.warehouse WHERE id_company = @company AND code = N'TOC-43A')
  + (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = N'/process/virtual-warehouses');
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53333, N'Seed rollback validation failed.', 1;
END

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @left AS rows_left, @@TRANCOUNT AS open_transactions;
