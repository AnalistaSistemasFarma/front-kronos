/*
  MANUAL PASS (TEST) — SGC · training with a Formación course (2026-11-26).
  WHAT IT DOES (idempotent; existing data untouched): the SAME DDL block as
  prisma/migrations/20261126180000_training_course_link/migration.sql (table dbo.sgc_training_course).
  ORDER: BEFORE the code. ROLLBACK: prisma/manual/2026-11-26-sgc-training-course-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51870, N'Unexpected database: this script is only for KRONOSDB_PRUEBAS.', 1;

SET XACT_ABORT ON;

-- Training course of an SGC request's training (table in dbo, OUTSIDE the validated sgc schema).
IF OBJECT_ID(N'dbo.sgc_training_course', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[sgc_training_course] (
    [id_training] INT NOT NULL,
    [course_id] INT NOT NULL,
    [linked_by] NVARCHAR(255) NOT NULL,
    [linked_at] DATETIME2 NOT NULL CONSTRAINT [sgc_training_course_linked_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [sgc_training_course_pkey] PRIMARY KEY CLUSTERED ([id_training])
  );
  CREATE NONCLUSTERED INDEX [sgc_training_course_course_id_idx] ON [dbo].[sgc_training_course]([course_id]);
END;

/* DDL-BLOCK-END */

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.sgc_training_course', N'U') AS sgc_training_course;
