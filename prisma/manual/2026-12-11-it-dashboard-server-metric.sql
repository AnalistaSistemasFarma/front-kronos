/*
  Dashboard TI - server agent (2026-12-11).
  Creates it_server_metric: CPU, memory, disks and uptime sent every 5 minutes
  by scripts/it-dashboard/server-agent.ps1 on each server (30 days of history).

  - Checks the database before any change (@expected_db).
  - Idempotent.
  - One transaction: COMMIT only if the validation passes, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: applied in KRONOSDB_PRUEBAS on 2026-12-11.
  PRODUCTION: change @expected_db to N'KRONOSDB'; run by the authorized
  operator (Nicolas Rivera or Cristian Baldion). Rollback at the end.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB_PRUEBAS';   -- production: N'KRONOSDB'
DECLARE @current_db sysname = DB_NAME();
IF @current_db <> @expected_db
BEGIN
  RAISERROR(N'Wrong database: %s (expected %s). Nothing was changed.', 16, 1, @current_db, @expected_db);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF OBJECT_ID(N'dbo.it_server_metric', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.it_server_metric (
      id            bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_server_metric PRIMARY KEY,
      host          nvarchar(100)  NOT NULL,
      sampled_at    datetime2(0)   NOT NULL,
      cpu_pct       decimal(5,2)   NOT NULL,
      mem_used_pct  decimal(5,2)   NOT NULL,
      mem_total_mb  int            NOT NULL,
      uptime_hours  decimal(9,1)   NULL,
      os_name       nvarchar(120)  NULL,
      disks         nvarchar(2000) NULL
    );
    CREATE INDEX IX_it_server_metric_host ON dbo.it_server_metric (host, sampled_at DESC);
  END;

  IF OBJECT_ID(N'dbo.it_server_metric', N'U') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed. Nothing was changed.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_server_metric') AS it_server_metric;

/* ROLLBACK (same rules)
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE dbo.it_server_metric;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
*/
