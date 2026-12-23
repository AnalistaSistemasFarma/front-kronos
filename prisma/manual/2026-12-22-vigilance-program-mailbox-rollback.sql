-- Rollback of 2026-12-22-vigilance-program-mailbox (TEST and PROD).
-- Drops the shared mailbox table: case e-mails go back to the personal mailbox of the company contact /
-- of the writer. Threads already linked to a shared mailbox stop reading replies (their history stays).
-- Save the SELECT result first if the addresses must be restored later.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.pharmacovigilance_program_mailbox', N'U') IS NOT NULL
BEGIN
  SELECT * FROM dbo.pharmacovigilance_program_mailbox;
  DROP TABLE dbo.pharmacovigilance_program_mailbox;
END

COMMIT TRANSACTION;
