/*
  MANUAL PASS (TEST) — Biomedical engineering · bulk operations (2026-11-30).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as
  prisma/migrations/20261130160000_biomed_bulk_operations/migration.sql (3 NULL columns and 1 index on dbo.biomed_equipo).
  ORDER: BEFORE the code. ROLLBACK: prisma/manual/2026-11-30-biomed-bulk-operations-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51960, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Date scheduled by hand (single or bulk «Programar mantenimiento»); cleared when a preventive maintenance is recorded.
IF COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_maintenance_date') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [scheduled_maintenance_date] DATE NULL; -- english-check-ignore: legacy table
-- SAP customer (CardCode) and delivery point (ship-to address name) where the equipment was distributed.
IF COL_LENGTH(N'dbo.biomed_equipo', N'customer_code') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [customer_code] NVARCHAR(50) NULL; -- english-check-ignore: legacy table
IF COL_LENGTH(N'dbo.biomed_equipo', N'ship_to_code') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [ship_to_code] NVARCHAR(100) NULL; -- english-check-ignore: legacy table
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'biomed_equipment_company_scheduled_idx' AND object_id = OBJECT_ID(N'dbo.biomed_equipo'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [biomed_equipment_company_scheduled_idx] ON [dbo].[biomed_equipo]([id_company], [scheduled_maintenance_date])';

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_maintenance_date') AS scheduled_col, COL_LENGTH(N'dbo.biomed_equipo', N'customer_code') AS customer_col, COL_LENGTH(N'dbo.biomed_equipo', N'ship_to_code') AS ship_to_col;
