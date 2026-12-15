/*
  Rollback for 2026-12-14-nexo-report-view-people-*.sql (drops nexo_report_view_person).
  Safe on KRONOSDB_PRUEBAS and KRONOSDB.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.nexo_report_view_person', N'U') IS NOT NULL DROP TABLE [dbo].[nexo_report_view_person];
IF OBJECT_ID(N'dbo.nexo_report_view_person', N'U') IS NOT NULL
BEGIN ROLLBACK TRANSACTION; THROW 53421, N'Validation failed: table still present.', 1; END;
COMMIT TRANSACTION;
