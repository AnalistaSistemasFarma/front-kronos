/*
  MANUAL PASS (TEST) — Biomedical engineering · life record and maintenance (2026-11-23).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as prisma/migrations/20261123150000_biomed_life_record/migration.sql.
  ORDER: BEFORE the code. HOW: Node script with `mssql` or SSMS, with a COPY_ONLY backup first.
  REVERSAL: prisma/manual/2026-11-23-biomed-life-record-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51592, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Life record of each equipment: intake date, useful life and preventive maintenance interval.
IF COL_LENGTH(N'dbo.biomed_equipo', N'intake_date') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [intake_date] DATE NULL; -- english-check-ignore: legacy table
IF COL_LENGTH(N'dbo.biomed_equipo', N'useful_life_years') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [useful_life_years] INT NULL CONSTRAINT [biomed_equipment_useful_life_ck] CHECK ([useful_life_years] IS NULL OR [useful_life_years] BETWEEN 1 AND 50); -- english-check-ignore: legacy table
IF COL_LENGTH(N'dbo.biomed_equipo', N'maintenance_interval_months') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [maintenance_interval_months] INT NULL CONSTRAINT [biomed_equipment_maintenance_interval_ck] CHECK ([maintenance_interval_months] IS NULL OR [maintenance_interval_months] BETWEEN 1 AND 120); -- english-check-ignore: legacy table

-- Filled form linked to its equipment and, for a new-equipment inspection, the equipment created when it is closed.
IF COL_LENGTH(N'dbo.biomed_registro', N'equipment_id') IS NULL
  ALTER TABLE [dbo].[biomed_registro] ADD [equipment_id] INT NULL; -- english-check-ignore: legacy table
IF COL_LENGTH(N'dbo.biomed_registro', N'equipment_json') IS NULL
  ALTER TABLE [dbo].[biomed_registro] ADD [equipment_json] NVARCHAR(MAX) NULL; -- english-check-ignore: legacy table
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'biomed_form_record_equipment_idx' AND object_id = OBJECT_ID(N'dbo.biomed_registro'))
  EXEC sp_executesql N'CREATE NONCLUSTERED INDEX [biomed_form_record_equipment_idx] ON [dbo].[biomed_registro]([equipment_id])'; -- english-check-ignore: legacy table

-- Maintenance of each equipment (preventive, corrective, metrological): never deleted, only voided with a reason.
IF OBJECT_ID(N'dbo.biomed_maintenance', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[biomed_maintenance] (
    [id_biomed_maintenance] INT NOT NULL IDENTITY(1,1),
    [id_company] INT NOT NULL,
    [equipment_id] INT NOT NULL,
    [performed_on] DATE NOT NULL,
    [kind] NVARCHAR(20) NOT NULL,
    [report_number] NVARCHAR(50) NULL,
    [checklist_json] NVARCHAR(MAX) NOT NULL CONSTRAINT [biomed_maintenance_checklist_df] DEFAULT N'[]',
    [notes] NVARCHAR(2000) NULL,
    [responsible] NVARCHAR(500) NOT NULL,
    [next_due] DATE NULL,
    [form_record_id] INT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [biomed_maintenance_status_df] DEFAULT N'active',
    [voided_by] NVARCHAR(255) NULL,
    [voided_at] DATETIME2 NULL,
    [void_reason] NVARCHAR(1000) NULL,
    [created_by] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [biomed_maintenance_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [biomed_maintenance_pkey] PRIMARY KEY CLUSTERED ([id_biomed_maintenance]),
    CONSTRAINT [biomed_maintenance_kind_ck] CHECK ([kind] IN (N'preventive', N'corrective', N'metrological')),
    CONSTRAINT [biomed_maintenance_status_ck] CHECK ([status] IN (N'active', N'voided'))
  );
  CREATE NONCLUSTERED INDEX [biomed_maintenance_equipment_date_idx] ON [dbo].[biomed_maintenance]([equipment_id], [performed_on]);
  CREATE NONCLUSTERED INDEX [biomed_maintenance_company_next_due_idx] ON [dbo].[biomed_maintenance]([id_company], [next_due]);
END;

-- A maintenance record is never deleted or changed: it only goes from active to voided (who, when and why).
IF OBJECT_ID(N'dbo.biomed_maintenance_guard', N'TR') IS NULL
  EXEC sp_executesql N'CREATE TRIGGER [dbo].[biomed_maintenance_guard] ON [dbo].[biomed_maintenance] AFTER UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM inserted) AND EXISTS (SELECT 1 FROM deleted)
    THROW 51590, N''Un mantenimiento no se borra: anúlelo con su motivo.'', 1;
  IF UPDATE(id_company) OR UPDATE(equipment_id) OR UPDATE(performed_on) OR UPDATE(kind) OR UPDATE(report_number) OR UPDATE(checklist_json)
     OR UPDATE(notes) OR UPDATE(responsible) OR UPDATE(next_due) OR UPDATE(form_record_id) OR UPDATE(created_by) OR UPDATE(created_at)
     OR EXISTS (SELECT 1 FROM deleted WHERE status = N''voided'')
    THROW 51591, N''Un mantenimiento registrado no se modifica: solo se anula con su motivo.'', 1;
END';

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, COL_LENGTH(N'dbo.biomed_equipo', N'maintenance_interval_months') AS interval_col, COL_LENGTH(N'dbo.biomed_registro', N'equipment_json') AS equipment_json, OBJECT_ID(N'dbo.biomed_maintenance', N'U') AS biomed_maintenance, OBJECT_ID(N'dbo.biomed_maintenance_guard', N'TR') AS guard_trigger;
