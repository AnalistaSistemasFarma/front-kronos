/*
  Dashboard TI - NOC (services per company, 2026-12-01).
  Creates it_noc_target and it_noc_check, and the scheduled job «it_noc_check» (every 5 minutes).
  Idempotent. Applied in KRONOSDB_PRUEBAS on 2026-12-01. Production only by the authorized operator.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

BEGIN TRY
  BEGIN TRAN;

  IF OBJECT_ID(N'dbo.it_noc_target', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.it_noc_target (
      id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_noc_target PRIMARY KEY,
      id_company  int            NOT NULL,
      kind        nvarchar(10)   NOT NULL CONSTRAINT CK_it_noc_target_kind CHECK (kind IN (N'ping', N'http', N'cert')),
      name        nvarchar(120)  NOT NULL,
      target      nvarchar(300)  NOT NULL,
      source      nvarchar(20)   NOT NULL CONSTRAINT DF_it_noc_target_source DEFAULT N'manual',
      active      bit            NOT NULL CONSTRAINT DF_it_noc_target_active DEFAULT 1,
      created_at  datetime2(0)   NOT NULL CONSTRAINT DF_it_noc_target_created_at DEFAULT SYSUTCDATETIME(),
      created_by  nvarchar(320)  NULL
    );
    CREATE INDEX IX_it_noc_target_company ON dbo.it_noc_target (id_company, active);
  END;

  IF OBJECT_ID(N'dbo.it_noc_check', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.it_noc_check (
      id          bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_noc_check PRIMARY KEY,
      id_target   int            NOT NULL,
      checked_at  datetime2(0)   NOT NULL,
      status      nvarchar(10)   NOT NULL CONSTRAINT CK_it_noc_check_status CHECK (status IN (N'green', N'yellow', N'red')),
      latency_ms  int            NULL,
      detail      nvarchar(300)  NULL
    );
    CREATE INDEX IX_it_noc_check_target ON dbo.it_noc_check (id_target, checked_at DESC);
  END;

  IF NOT EXISTS (SELECT 1 FROM dbo.scheduled_job WHERE job_type = N'it_noc_check')
  BEGIN
    DECLARE @Next DATETIME = DATEADD(MINUTE, 5, GETDATE());
    EXEC sp_executesql N'INSERT INTO dbo.scheduled_job (name, job_type, payload, cron_expression, next_run_date, active, source_module, created_by, created_at)
      VALUES (N''Dashboard TI · monitoreo de servicios (NOC)'', N''it_noc_check'', NULL, N''*/5 * * * *'', @Next, 1, N''dashboard-ti'', N''sistema'', GETDATE());',
      N'@Next DATETIME', @Next = @Next;
  END;

  IF OBJECT_ID(N'dbo.it_noc_target', N'U') IS NULL
     OR OBJECT_ID(N'dbo.it_noc_check', N'U') IS NULL
     OR (SELECT COUNT(*) FROM dbo.scheduled_job WHERE job_type = N'it_noc_check') <> 1
  BEGIN
    ROLLBACK;
    THROW 50001, N'Validation failed. Nothing was changed.', 1;
  END;

  COMMIT;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_noc_target') AS targets, OBJECT_ID(N'dbo.it_noc_check') AS checks,
  (SELECT COUNT(*) FROM dbo.scheduled_job WHERE job_type = N'it_noc_check') AS job;
