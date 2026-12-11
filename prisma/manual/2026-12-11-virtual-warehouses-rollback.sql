/*
  ROLLBACK — Virtual warehouses (2026-12-11). Run ONLY AFTER the code is rolled back.
  DATABASE: KRONOSDB_PRUEBAS, kronos_ci or KRONOSDB.
  Removes the subprocess «Bodegas virtuales» (/process/virtual-warehouses) with its grants and the six
  warehouse_* tables. All warehouse data is lost (it can be recreated with the seed script).

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci', N'KRONOSDB')
  THROW 53311, N'Unexpected database for the virtual warehouses rollback.', 1;

BEGIN TRANSACTION;

DELETE suc FROM dbo.subprocess_user_company suc
  JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
 WHERE s.subprocess_url = N'/process/virtual-warehouses';
DELETE FROM dbo.subprocess WHERE subprocess_url = N'/process/virtual-warehouses';

IF OBJECT_ID(N'dbo.warehouse_zone_document', N'U') IS NOT NULL DROP TABLE [dbo].[warehouse_zone_document];
IF OBJECT_ID(N'dbo.warehouse_zone', N'U') IS NOT NULL DROP TABLE [dbo].[warehouse_zone];
IF OBJECT_ID(N'dbo.warehouse_rack', N'U') IS NOT NULL DROP TABLE [dbo].[warehouse_rack];
IF OBJECT_ID(N'dbo.warehouse_route', N'U') IS NOT NULL DROP TABLE [dbo].[warehouse_route];
IF OBJECT_ID(N'dbo.warehouse_plan', N'U') IS NOT NULL DROP TABLE [dbo].[warehouse_plan];
IF OBJECT_ID(N'dbo.warehouse', N'U') IS NOT NULL DROP TABLE [dbo].[warehouse];

DECLARE @left INT = (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo') AND name IN (
  N'warehouse', N'warehouse_plan', N'warehouse_zone', N'warehouse_zone_document', N'warehouse_rack', N'warehouse_route'))
  + (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = N'/process/virtual-warehouses');
IF @left <> 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53312, N'Rollback validation failed: virtual warehouse objects are still present.', 1;
END

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @left AS objects_left, @@TRANCOUNT AS open_transactions;
