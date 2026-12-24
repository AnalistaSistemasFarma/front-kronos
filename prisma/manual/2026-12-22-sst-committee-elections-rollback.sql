-- Rollback of 2026-12-22-sst-committee-elections (TEST and PROD).
-- Removes the hub card, its grants and the four tables WITH ALL ELECTIONS, VOTERS AND BALLOTS.
-- Export the results of any real election before running it.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DELETE suc
FROM dbo.subprocess_user_company suc
INNER JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
WHERE s.subprocess_url IN (N'/process/sst-elections', N'process/sst-elections');
DELETE FROM dbo.subprocess WHERE subprocess_url IN (N'/process/sst-elections', N'process/sst-elections');

IF OBJECT_ID(N'dbo.sst_election_nomination', N'U') IS NOT NULL DROP TABLE dbo.sst_election_nomination;
IF OBJECT_ID(N'dbo.sst_election_ballot', N'U') IS NOT NULL DROP TABLE dbo.sst_election_ballot;
IF OBJECT_ID(N'dbo.sst_election_voter', N'U') IS NOT NULL DROP TABLE dbo.sst_election_voter;
IF OBJECT_ID(N'dbo.sst_election_candidate', N'U') IS NOT NULL DROP TABLE dbo.sst_election_candidate;
IF OBJECT_ID(N'dbo.sst_election', N'U') IS NOT NULL DROP TABLE dbo.sst_election;

COMMIT TRANSACTION;
