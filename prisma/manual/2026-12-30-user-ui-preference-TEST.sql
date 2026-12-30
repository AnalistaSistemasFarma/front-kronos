-- TEST (KRONOSDB_PRUEBAS). Same script for PROD after the database name changes.
-- Preferences of the interface by person (key and value). The celebrations use the key feedback.celebration.
-- Same table as 2026-11-18-preferencias-ui-usuario-PRUEBAS.sql: where that script ran, this one only validates.
-- No row is needed: without a row a person has the default. Without the table the app works and tells that the choice was not saved.
-- Additive and idempotent. ROLLBACK: 2026-12-30-celebration-preference-rollback.sql.

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.user_ui_preference', N'U') IS NULL
    CREATE TABLE dbo.user_ui_preference (
      id_user NVARCHAR(255) NOT NULL,
      pref_key NVARCHAR(100) NOT NULL,
      pref_value NVARCHAR(4000) NOT NULL,
      updated_at DATETIME2 NOT NULL CONSTRAINT DF_user_ui_preference_updated DEFAULT (SYSUTCDATETIME()),
      CONSTRAINT PK_user_ui_preference PRIMARY KEY (id_user, pref_key)
    );

  -- max_length is in bytes: two for each NVARCHAR character.
  IF (SELECT COUNT(*) FROM sys.columns AS c
      JOIN (VALUES (N'id_user', N'nvarchar', 510), (N'pref_key', N'nvarchar', 200), (N'pref_value', N'nvarchar', 8000), (N'updated_at', N'datetime2', 8))
        AS expected (name, type_name, max_length)
        ON expected.name = c.name AND expected.type_name = TYPE_NAME(c.user_type_id) AND expected.max_length = c.max_length
      WHERE c.object_id = OBJECT_ID(N'dbo.user_ui_preference', N'U')) <> 4
    THROW 51002, N'user_ui_preference does not have the expected columns', 1;
  IF (SELECT COUNT(*) FROM sys.key_constraints AS k
      JOIN sys.index_columns AS i ON i.object_id = k.parent_object_id AND i.index_id = k.unique_index_id
      WHERE k.parent_object_id = OBJECT_ID(N'dbo.user_ui_preference', N'U') AND k.type = N'PK'
        AND COL_NAME(i.object_id, i.column_id) IN (N'id_user', N'pref_key')) <> 2
    THROW 51003, N'user_ui_preference does not have the expected primary key', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT COUNT(*) AS preference_rows FROM dbo.user_ui_preference;
