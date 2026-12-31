-- ROLLBACK of the celebrations. TEST (KRONOSDB_PRUEBAS). Same script for PROD after the database name changes.
-- Deletes only the choices of the celebrations (feedback.celebration). It never drops the table: colors, column widths and other
-- preferences live there. ORDER: after the code without celebrations is running, or people could save the key again.
-- The choices are lost. Without them everybody has the default.

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRY
  IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 51000, N'Wrong database: run this script on KRONOSDB_PRUEBAS', 1;
  IF OBJECT_ID(N'dbo.user_ui_preference', N'U') IS NOT NULL
  BEGIN
    DECLARE @expected INT, @deleted INT;
    BEGIN TRANSACTION;

    SELECT @expected = COUNT(*) FROM dbo.user_ui_preference WITH (UPDLOCK, HOLDLOCK) WHERE pref_key = N'feedback.celebration';
    DELETE FROM dbo.user_ui_preference WHERE pref_key = N'feedback.celebration';
    SET @deleted = @@ROWCOUNT;

    IF @deleted <> @expected THROW 51001, N'The deleted rows do not match the expected ones', 1;
    IF EXISTS (SELECT 1 FROM dbo.user_ui_preference WHERE pref_key = N'feedback.celebration')
      THROW 51002, N'Celebration rows are still there', 1;

    COMMIT TRANSACTION;
    SELECT @deleted AS deleted_rows;
  END;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
