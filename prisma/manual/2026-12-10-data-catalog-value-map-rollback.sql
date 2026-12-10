/*
  Rollback of 2026-12-10-data-catalog-value-map-*.sql (PRUEBAS or PROD): drops the value maps
  and restores the CHECK of data_catalog_change_log.entity (deletes its value_map log rows first).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.data_catalog_value_map', N'U') IS NOT NULL DROP TABLE dbo.data_catalog_value_map;
DELETE FROM dbo.data_catalog_change_log WHERE entity = N'value_map';
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_change_log_entity_ck')
  ALTER TABLE dbo.data_catalog_change_log DROP CONSTRAINT data_catalog_change_log_entity_ck;
ALTER TABLE dbo.data_catalog_change_log ADD CONSTRAINT data_catalog_change_log_entity_ck CHECK (entity IN (N'source', N'field', N'row_rule', N'access', N'preview'));
IF OBJECT_ID(N'dbo.data_catalog_value_map', N'U') IS NOT NULL
BEGIN ROLLBACK TRANSACTION; THROW 53313, N'Validation failed.', 1; END;
COMMIT TRANSACTION;
