-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Photo of what each agent reaches through the document connectors. An operator inserts it without keys or hashes.
-- Only the page of agent controls reads it, for administrators. Additive and idempotent. Dates are UTC.
-- The content names mailboxes of people: never commit it. ROLLBACK: DROP TABLE dbo.agent_connection_snapshot;

SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.agent_connection_snapshot', N'U') IS NULL
    CREATE TABLE dbo.agent_connection_snapshot (
      id_snapshot INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_agent_connection_snapshot PRIMARY KEY,
      taken_at DATETIME2(3) NOT NULL,
      content_json NVARCHAR(MAX) NOT NULL,
      created_by NVARCHAR(255) NOT NULL,
      CONSTRAINT CK_agent_connection_snapshot_json CHECK (ISJSON(content_json) = 1),
      CONSTRAINT CK_agent_connection_snapshot_keys CHECK (content_json NOT LIKE N'%sha256%')
    );

  IF (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.agent_connection_snapshot')) <> 4
    THROW 51002, N'The snapshot table does not have the expected shape', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.agent_connection_snapshot') AS agent_connection_snapshot;
