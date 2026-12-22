-- TEST (KRONOSDB_PRUEBAS).
-- SST committee elections (COPASST and Workplace Coexistence Committee): elections, candidates,
-- enabled voters and SECRET ballots, plus the hub card «Elecciones de comités SST» (Talento Humano).
-- Idempotent. Also grants the pilot access to the project owner.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

-- 1. Elections: one per company, committee and period.
IF OBJECT_ID(N'dbo.sst_election', N'U') IS NULL
  CREATE TABLE dbo.sst_election (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sst_election PRIMARY KEY,
    id_company INT NOT NULL CONSTRAINT FK_sst_election_company REFERENCES dbo.company (id_company),
    committee_key NVARCHAR(20) NOT NULL CONSTRAINT CK_sst_election_committee CHECK (committee_key IN (N'copasst', N'coexistence')),
    title NVARCHAR(150) NOT NULL,
    description NVARCHAR(1000) NULL,
    period_label NVARCHAR(60) NULL,
    seats TINYINT NOT NULL CONSTRAINT CK_sst_election_seats CHECK (seats BETWEEN 1 AND 4),
    public_code NVARCHAR(20) NOT NULL CONSTRAINT UQ_sst_election_code UNIQUE,
    status NVARCHAR(10) NOT NULL CONSTRAINT DF_sst_election_status DEFAULT (N'draft')
      CONSTRAINT CK_sst_election_status CHECK (status IN (N'draft', N'open', N'closed')),
    opens_at DATETIME2(0) NULL,
    closes_at DATETIME2(0) NULL,
    created_by NVARCHAR(1000) NOT NULL,
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_sst_election_created DEFAULT (SYSUTCDATETIME()),
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_sst_election_updated DEFAULT (SYSUTCDATETIME()),
    opened_at DATETIME2(0) NULL,
    closed_at DATETIME2(0) NULL
  );

-- 2. Candidates (workers who stand for election). The photo is a small WebP/JPEG/PNG (max 400 KB).
IF OBJECT_ID(N'dbo.sst_election_candidate', N'U') IS NULL
  CREATE TABLE dbo.sst_election_candidate (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sst_election_candidate PRIMARY KEY,
    id_election INT NOT NULL CONSTRAINT FK_sst_election_candidate_election REFERENCES dbo.sst_election (id),
    full_name NVARCHAR(150) NOT NULL,
    area NVARCHAR(120) NULL,
    position NVARCHAR(120) NULL,
    proposal NVARCHAR(1000) NULL,
    photo VARBINARY(MAX) NULL,
    photo_type NVARCHAR(20) NULL,
    display_order INT NOT NULL CONSTRAINT DF_sst_election_candidate_order DEFAULT (0),
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_sst_election_candidate_created DEFAULT (SYSUTCDATETIME())
  );

-- 3. Enabled voters loaded by SST. voted_at says WHO voted (participation), never WHAT.
IF OBJECT_ID(N'dbo.sst_election_voter', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sst_election_voter (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_sst_election_voter PRIMARY KEY,
    id_election INT NOT NULL CONSTRAINT FK_sst_election_voter_election REFERENCES dbo.sst_election (id),
    document NVARCHAR(12) NOT NULL,
    full_name NVARCHAR(150) NOT NULL,
    email NVARCHAR(254) NULL,
    area NVARCHAR(120) NULL,
    voted_at DATETIME2(0) NULL,
    contact_email NVARCHAR(254) NULL,
    receipt_code NVARCHAR(12) NULL,
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_sst_election_voter_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_sst_election_voter_document UNIQUE (id_election, document)
  );
END

-- 4. Ballots: SECRET. No voter, no time; random clustered key so rows keep no order of arrival.
--    id_candidate NULL = blank vote.
IF OBJECT_ID(N'dbo.sst_election_ballot', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sst_election_ballot (
    id UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_sst_election_ballot_id DEFAULT (NEWID()) CONSTRAINT PK_sst_election_ballot PRIMARY KEY CLUSTERED,
    id_election INT NOT NULL CONSTRAINT FK_sst_election_ballot_election REFERENCES dbo.sst_election (id),
    id_candidate INT NULL CONSTRAINT FK_sst_election_ballot_candidate REFERENCES dbo.sst_election_candidate (id)
  );
  CREATE INDEX IX_sst_election_ballot_election ON dbo.sst_election_ballot (id_election, id_candidate);
END

-- 5. Hub card under «Talento Humano».
DECLARE @process INT = (SELECT TOP 1 id_process FROM dbo.process WHERE process = N'Talento Humano');
IF @process IS NULL THROW 53200, N'Process Talento Humano not found.', 1;
IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url IN (N'/process/sst-elections', N'process/sst-elections'))
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
  VALUES (N'Elecciones de comités SST', @process, N'/process/sst-elections');

-- 6. TEST only: pilot access for the project owner in every company they belong to.
DECLARE @pilot_email NVARCHAR(320) = N'juan.fonseca@gsslatam.com';
IF (SELECT COUNT(*) FROM dbo.[user] WHERE LOWER(email) = @pilot_email AND isActive = 1) <> 1
  THROW 53201, N'Pilot user not found or not unique.', 1;
DECLARE @pilot NVARCHAR(1000) = (SELECT id FROM dbo.[user] WHERE LOWER(email) = @pilot_email AND isActive = 1);
INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT s.id_subprocess, cu.id_company_user
FROM dbo.company_user cu
CROSS JOIN dbo.subprocess s
WHERE cu.id_user = @pilot
  AND s.subprocess_url = N'/process/sst-elections'
  AND NOT EXISTS (SELECT 1 FROM dbo.subprocess_user_company x WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user);

SELECT s.id_subprocess, s.subprocess, s.subprocess_url, COUNT(suc.id_subprocess_user_company) AS grants
FROM dbo.subprocess s
LEFT JOIN dbo.subprocess_user_company suc ON suc.id_subprocess = s.id_subprocess
WHERE s.subprocess_url = N'/process/sst-elections'
GROUP BY s.id_subprocess, s.subprocess, s.subprocess_url;

COMMIT TRANSACTION;
