/*
  Dashboard TI - table it_topology_node: network topology of each company.
  Every node is an asset of the company, optionally connected to a parent node
  (self reference). 2026-11-29.

  - Checks the database before any change (@expected_db).
  - Idempotent: creates the table only if it does not exist.
  - One transaction: COMMIT only if the table exists afterwards, otherwise
    ROLLBACK + THROW. Never leaves a transaction open.

  PRUEBAS: already applied in KRONOSDB_PRUEBAS on 2026-11-29.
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

  IF OBJECT_ID(N'dbo.it_topology_node', N'U') IS NULL
    EXEC (N'
      CREATE TABLE dbo.it_topology_node (
        id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_it_topology_node PRIMARY KEY,
        id_company  int            NOT NULL,
        id_asset    int            NOT NULL,
        parent_id   int            NULL CONSTRAINT FK_it_topology_node_parent REFERENCES dbo.it_topology_node (id),
        created_at  datetime2(0)   NOT NULL CONSTRAINT DF_it_topology_node_created_at DEFAULT SYSUTCDATETIME(),
        created_by  nvarchar(320)  NULL,
        CONSTRAINT UQ_it_topology_node_asset UNIQUE (id_company, id_asset)
      );
      CREATE INDEX IX_it_topology_node_parent ON dbo.it_topology_node (parent_id);');

  IF OBJECT_ID(N'dbo.it_topology_node', N'U') IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50001, N'Validation failed: table it_topology_node was not created. Rolled back.', 1;
  END;

  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;

SELECT DB_NAME() AS db, OBJECT_ID(N'dbo.it_topology_node', N'U') AS it_topology_node;

/* ---------------------------------------------------------------------------
   ROLLBACK - drops the table (loses the topologies, not the assets).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  BEGIN TRAN;
  DROP TABLE IF EXISTS dbo.it_topology_node;
  COMMIT TRAN;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;
--------------------------------------------------------------------------- */
