/*
  Migration: BIOMEDICAL ENGINEERING · BULK OPERATIONS (2026-11-30; Calidad OLP meeting): scheduled maintenance date and
  the SAP customer / delivery point of each equipment. ADDITIVE and IDEMPOTENT (NULL columns). ⚠️ BEFORE the code.

  DDL-BLOCK-START (the TEST and PROD manual scripts repeat this block verbatim;
  lib/biomedica/__tests__/bulkOperations.test.ts checks they stay equal).
*/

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
