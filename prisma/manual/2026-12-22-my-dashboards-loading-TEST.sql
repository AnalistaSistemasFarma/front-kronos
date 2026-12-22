/*
  APPLY (TEST) — "Mis tableros": progressive loading. 2026-12-22.
  Requested by Nicolás Rivera, SynerLink conversation 1, message 59919.

  WHAT IT DOES (idempotent, only new objects):
    dashboard_fact_slice   last result of a source for ONE company, window and set of fields (gzip).
                           Kept 72 hours; the app deletes older rows. Read only by the dashboards,
                           by exact key, after checking the access of the person.
    dashboard_load_lease   which process is reading a SAP server now (one at a time).
    dashboard_load_stat    measured cost per source and company (design guard).
  Without these tables the app works as before (results only in the memory of each process).
  Reversal: 2026-12-22-my-dashboards-loading-rollback.sql.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation, COMMIT or ROLLBACK + THROW.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci')
  THROW 53241, N'Unexpected database for this script.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.dashboard_fact_slice', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.dashboard_fact_slice (
    slice_key   CHAR(64)       NOT NULL CONSTRAINT dashboard_fact_slice_pk PRIMARY KEY,
    source_key  NVARCHAR(64)   NOT NULL,
    id_company  INT            NOT NULL,
    loaded_at   DATETIME2(3)   NOT NULL,
    load_ms     INT            NOT NULL,
    fact_count  INT            NOT NULL,
    payload     VARBINARY(MAX) NOT NULL
  );
  CREATE INDEX dashboard_fact_slice_loaded_idx ON dbo.dashboard_fact_slice (loaded_at);
END;

IF OBJECT_ID(N'dbo.dashboard_load_lease', N'U') IS NULL
  CREATE TABLE dbo.dashboard_load_lease (
    lane        NVARCHAR(200)  NOT NULL CONSTRAINT dashboard_load_lease_pk PRIMARY KEY,
    owner       NVARCHAR(80)   NOT NULL,
    expires_at  DATETIME2(3)   NOT NULL,
    wanted_at   DATETIME2(3)   NULL
  );

IF OBJECT_ID(N'dbo.dashboard_load_stat', N'U') IS NULL
  CREATE TABLE dbo.dashboard_load_stat (
    source_key    NVARCHAR(64) NOT NULL,
    id_company    INT          NOT NULL,
    ms_per_month  FLOAT        NOT NULL,
    samples       INT          NOT NULL,
    last_ms       INT          NOT NULL,
    last_months   INT          NOT NULL,
    last_facts    INT          NOT NULL,
    measured_at   DATETIME2(3) NOT NULL CONSTRAINT dashboard_load_stat_measured_df DEFAULT SYSUTCDATETIME(),
    CONSTRAINT dashboard_load_stat_pk PRIMARY KEY (source_key, id_company)
  );

IF (SELECT COUNT(*) FROM sys.columns WHERE object_id IN
     (OBJECT_ID(N'dbo.dashboard_fact_slice'), OBJECT_ID(N'dbo.dashboard_load_lease'), OBJECT_ID(N'dbo.dashboard_load_stat'))) <> 19
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53242, N'Validation failed: nothing was changed.', 1;
END;
COMMIT TRANSACTION;

SELECT t.name, COUNT(c.column_id) AS columns_count, @@TRANCOUNT AS open_transactions
  FROM sys.tables t INNER JOIN sys.columns c ON c.object_id = t.object_id
 WHERE t.name IN (N'dashboard_fact_slice', N'dashboard_load_lease', N'dashboard_load_stat')
 GROUP BY t.name;
