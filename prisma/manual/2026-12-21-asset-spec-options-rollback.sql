-- Rollback for 2026-12-21-asset-spec-options.
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.asset_spec_option', N'U') IS NOT NULL
  DROP TABLE dbo.asset_spec_option;

IF OBJECT_ID(N'dbo.asset_spec_option', N'U') IS NOT NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53311, N'Rollback failed: dbo.asset_spec_option still exists.', 1;
END

COMMIT TRANSACTION;
