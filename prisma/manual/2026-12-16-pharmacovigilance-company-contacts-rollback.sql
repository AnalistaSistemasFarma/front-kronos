-- ROLLBACK of 2026-12-16-pharmacovigilance-company-contacts (TEST and PROD).
-- Drops the contact map only. Does NOT revert process assignees or subprocess grants
-- (those stay with Gabriela / Diana / Daniel on purpose).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.pharmacovigilance_company_contact', N'U') IS NOT NULL
  DROP TABLE dbo.pharmacovigilance_company_contact;

COMMIT TRANSACTION;
