/*
  Migration: BIOMEDICAL ENGINEERING · SCHEDULE ADMINISTRATORS AND RESPONSIBLE ENGINEER (2026-12-15; CCAA meeting 2026-12-14).
  1 NULL column on dbo.biomed_equipo. ADDITIVE and IDEMPOTENT. ⚠️ BEFORE the code.
  The manual TEST/PROD scripts also create the permission marker «SGC · Ingeniería biomédica · administrador».

  DDL-BLOCK-START (the TEST and PROD manual scripts repeat this block verbatim;
  lib/biomedica/__tests__/scheduleAdmin.test.ts checks they stay equal).
*/

SET XACT_ABORT ON;

-- Responsible engineer (email) of the scheduled maintenance; cleared when the next preventive is recorded.
IF COL_LENGTH(N'dbo.biomed_equipo', N'scheduled_engineer_email') IS NULL
  ALTER TABLE [dbo].[biomed_equipo] ADD [scheduled_engineer_email] NVARCHAR(255) NULL; -- english-check-ignore: legacy table

/* DDL-BLOCK-END */
