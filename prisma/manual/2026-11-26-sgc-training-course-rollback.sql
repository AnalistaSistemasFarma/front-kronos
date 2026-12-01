/*
  ROLLBACK — SGC · training with a Formación course (2026-11-26). Deploy the previous CODE first.
  Refuses if there are links unless: EXEC sp_set_session_context N'sgc_training_course_rollback_accepts_loss', 1;
  (Enrollments created in Formación are NOT deleted: they belong to the employees.)
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 51872, N'Unexpected database: this rollback only runs on KRONOSDB, KRONOSDB_PRUEBAS or kronos_ci.', 1;

DECLARE @n INT = 0;
IF OBJECT_ID(N'dbo.sgc_training_course', N'U') IS NOT NULL EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.sgc_training_course', N'@n INT OUTPUT', @n = @n OUTPUT;
IF @n > 0 AND ISNULL(CAST(SESSION_CONTEXT(N'sgc_training_course_rollback_accepts_loss') AS INT), 0) <> 1
  THROW 51873, N'There are trainings linked to courses: set sgc_training_course_rollback_accepts_loss to confirm.', 1;
IF OBJECT_ID(N'dbo.sgc_training_course', N'U') IS NOT NULL DROP TABLE [dbo].[sgc_training_course];
SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.sgc_training_course', N'U') AS sgc_training_course;
