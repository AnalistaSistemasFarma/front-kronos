-- ROLLBACK of 2026-12-16-pharmacovigilance-cases (TEST).
-- Drops the case status, the interactions history and the e-mail templates.
-- The code keeps working without them (the module shows every case as «Recibido» and hides the actions).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.pharmacovigilance_case_event', N'U') IS NOT NULL DROP TABLE dbo.pharmacovigilance_case_event;
IF OBJECT_ID(N'dbo.pharmacovigilance_case', N'U') IS NOT NULL DROP TABLE dbo.pharmacovigilance_case;
IF OBJECT_ID(N'dbo.pharmacovigilance_email_template', N'U') IS NOT NULL DROP TABLE dbo.pharmacovigilance_email_template;

COMMIT TRANSACTION;
