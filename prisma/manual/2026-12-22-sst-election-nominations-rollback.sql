-- Rollback of 2026-12-22-sst-election-nominations (TEST and PROD).
-- Drops the nominations WITH ALL THEIR DATA and takes the elections in nominations back to 'draft'.
-- The candidates SST already created stay.
-- sst_election.status stays NVARCHAR(20) (widened by the script): harmless for the old values.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.sst_election_nomination', N'U') IS NOT NULL DROP TABLE dbo.sst_election_nomination;

IF OBJECT_ID(N'dbo.sst_election', N'U') IS NOT NULL
BEGIN
  UPDATE dbo.sst_election SET status = N'draft' WHERE status = N'nominations';
  IF OBJECT_ID(N'dbo.CK_sst_election_status', N'C') IS NOT NULL ALTER TABLE dbo.sst_election DROP CONSTRAINT CK_sst_election_status;
  ALTER TABLE dbo.sst_election ADD CONSTRAINT CK_sst_election_status CHECK (status IN (N'draft', N'open', N'closed'));
END

COMMIT TRANSACTION;
