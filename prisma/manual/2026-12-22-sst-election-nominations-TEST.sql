-- TEST (KRONOSDB_PRUEBAS).
-- SST committee elections, nominations stage (before the vote): each enabled worker stands for election or
-- nominates a colleague (name and area), once per election; SST reviews and turns them into candidates.
-- Needs 2026-12-22-sst-committee-elections-TEST.sql. Idempotent. Rollback: 2026-12-22-sst-election-nominations-rollback.sql.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 53210, N'This script is for KRONOSDB_PRUEBAS only.', 1;
IF OBJECT_ID(N'dbo.sst_election', N'U') IS NULL OR OBJECT_ID(N'dbo.sst_election_voter', N'U') IS NULL
  THROW 53211, N'Run 2026-12-22-sst-committee-elections-TEST.sql first.', 1;

BEGIN TRANSACTION;

-- 1. New stage 'nominations' between 'draft' and 'open'.
--    status was NVARCHAR(10) and 'nominations' has 11 characters: widen it first. Changing the length of
--    a variable-length column is allowed with its DEFAULT and CHECK constraints in place.
IF COL_LENGTH(N'dbo.sst_election', N'status') < 40
  ALTER TABLE dbo.sst_election ALTER COLUMN status NVARCHAR(20) NOT NULL;
IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = N'CK_sst_election_status' AND parent_object_id = OBJECT_ID(N'dbo.sst_election') AND definition LIKE N'%nominations%'
)
BEGIN
  IF OBJECT_ID(N'dbo.CK_sst_election_status', N'C') IS NOT NULL ALTER TABLE dbo.sst_election DROP CONSTRAINT CK_sst_election_status;
  ALTER TABLE dbo.sst_election ADD CONSTRAINT CK_sst_election_status CHECK (status IN (N'draft', N'nominations', N'open', N'closed'));
END

-- 2. Nominations: one per voter and election (UQ). Not secret: SST reviews them, but the screen never
--    shows who nominated whom. nominee_voter_id is set for self nominations (name and area from the list).
IF OBJECT_ID(N'dbo.sst_election_nomination', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sst_election_nomination (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sst_election_nomination PRIMARY KEY,
    id_election INT NOT NULL CONSTRAINT FK_sst_election_nomination_election REFERENCES dbo.sst_election (id),
    id_voter INT NOT NULL CONSTRAINT FK_sst_election_nomination_voter REFERENCES dbo.sst_election_voter (id),
    kind NVARCHAR(10) NOT NULL CONSTRAINT CK_sst_election_nomination_kind CHECK (kind IN (N'self', N'other')),
    nominee_name NVARCHAR(150) NOT NULL,
    nominee_area NVARCHAR(120) NULL,
    nominee_voter_id INT NULL CONSTRAINT FK_sst_election_nomination_nominee REFERENCES dbo.sst_election_voter (id),
    contact_email NVARCHAR(254) NULL,
    review_status NVARCHAR(10) NOT NULL CONSTRAINT DF_sst_election_nomination_review DEFAULT (N'pending')
      CONSTRAINT CK_sst_election_nomination_review CHECK (review_status IN (N'pending', N'accepted', N'rejected')),
    id_candidate INT NULL CONSTRAINT FK_sst_election_nomination_candidate REFERENCES dbo.sst_election_candidate (id) ON DELETE SET NULL,
    reviewed_by NVARCHAR(1000) NULL,
    reviewed_at DATETIME2(0) NULL,
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_sst_election_nomination_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_sst_election_nomination_voter UNIQUE (id_election, id_voter)
  );
END

SELECT DB_NAME() AS base,
       (SELECT definition FROM sys.check_constraints WHERE name = N'CK_sst_election_status') AS status_rule,
       OBJECT_ID(N'dbo.sst_election_nomination', N'U') AS nomination_table;

COMMIT TRANSACTION;
