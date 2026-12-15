/*
  Agent audit -> Inventory -> Machines: table dbo.agent_machine_snapshot.
  One row per fleet Mac and sample (every 10 minutes) published by
  scripts/agent-inventory/machine_metrics.py through
  POST /api/chat/auditoria/inventario/machines. The application keeps 30 days
  (it deletes older rows on every publish). No Prisma model. 2026-11-30.

  - Checks the database before any change (@expected_db).
  - Idempotent: creates the table only if it does not exist.
  - One transaction: COMMIT only if the table and its index exist afterwards,
    otherwise ROLLBACK + THROW. Never leaves a transaction open.
  - Lock risk: none (CREATE TABLE of a new object, no existing data touched).

  Environment: TEST (KRONOSDB_PRUEBAS). Rollback at the end (commented).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB_PRUEBAS';
DECLARE @current_db sysname = DB_NAME();
IF @current_db <> @expected_db
BEGIN
  RAISERROR(N'Wrong database: %s (expected %s). Nothing was changed.', 16, 1, @current_db, @expected_db);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  IF OBJECT_ID(N'dbo.agent_machine_snapshot', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.agent_machine_snapshot (
        id              bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_machine_snapshot PRIMARY KEY,
        machine_code    nvarchar(40)   NOT NULL,
        sampled_at      datetime2(0)   NOT NULL,
        collector_host  nvarchar(80)   NULL,
        payload_json    nvarchar(max)  NOT NULL CONSTRAINT CK_agent_machine_snapshot_json CHECK (ISJSON(payload_json) = 1),
        created_at      datetime2(0)   NOT NULL CONSTRAINT DF_agent_machine_snapshot_created_at DEFAULT SYSUTCDATETIME()
      );
      CREATE INDEX IX_agent_machine_snapshot_machine ON dbo.agent_machine_snapshot (machine_code, id);
      CREATE INDEX IX_agent_machine_snapshot_sampled ON dbo.agent_machine_snapshot (sampled_at);');

  IF OBJECT_ID(N'dbo.agent_machine_snapshot', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_agent_machine_snapshot_machine'
                    AND object_id = OBJECT_ID(N'dbo.agent_machine_snapshot'))
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed: table agent_machine_snapshot was not created. Rolled back.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_machine_snapshot', N'U') AS agent_machine_snapshot;

/* ---------------------------------------------------------------------------
   ROLLBACK - drops the table (loses only the machine history).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE IF EXISTS dbo.agent_machine_snapshot;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
