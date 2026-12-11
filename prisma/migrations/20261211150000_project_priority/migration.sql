/*
  Migration: PROJECT PRIORITY (2026-12-11). ADDITIVE and IDEMPOTENT: one NULLABLE column on dbo.chat_project
  and its CHECK constraint, no data changes. Requested by Nicolás Rivera (SynerLink prod conversation 1,
  message 51744): "Quiero poder establecer prioridades y que aparezcan los proyectos por orden de prioridad".

    priority  NVARCHAR(10) NULL   'critical' | 'high' | 'medium' | 'low'; NULL = "Sin prioridad"
    CHECK chat_project_priority_ck: NULL or one of the four values

  No index: the portfolio sorts in memory (65-100 projects), the column is never searched alone.
  BEFORE the code (Prisma selects the column). Run by hand with the per-environment scripts:
      prisma/manual/2026-12-11-project-priority-TEST.sql   (KRONOSDB_PRUEBAS)
      prisma/manual/2026-12-11-project-priority-PROD.sql   (KRONOSDB)
  ROLLBACK: prisma/manual/2026-12-11-project-priority-rollback.sql (only AFTER the code is rolled back).
  The DDL block below is repeated verbatim in the TEST and PROD scripts
  (lib/proyectos/__tests__/priority-sql.test.ts checks they stay equal).
*/

SET XACT_ABORT ON;

/* DDL-BLOCK-START */
IF COL_LENGTH(N'dbo.chat_project', N'priority') IS NULL
  ALTER TABLE dbo.chat_project ADD priority NVARCHAR(10) NULL;

-- The constraint references the new column: dynamic SQL so the batch compiles before it exists.
IF OBJECT_ID(N'dbo.chat_project_priority_ck', N'C') IS NULL
  EXEC(N'ALTER TABLE dbo.chat_project WITH CHECK ADD CONSTRAINT chat_project_priority_ck
    CHECK (priority IS NULL OR priority IN (N''critical'', N''high'', N''medium'', N''low''));');
/* DDL-BLOCK-END */
