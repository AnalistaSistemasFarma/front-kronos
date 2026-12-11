/*
  KRONOSDB (PROD, NOT RUN; only if the creation script ran with 20.000): data_catalog_source.max_facts may go up to 100.000 (was 20.000).
  Two years of purchase order lines of the 7 companies are about 43.000 rows in PRUEBAS.
  The PROD creation script (2026-12-10-data-catalog-PROD.sql, not run) already has 100.000.
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  Rollback: the same steps with 20000 (only if no source has max_facts > 20000).
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53301, N'KRONOSDB only.', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_facts_ck')
  ALTER TABLE dbo.data_catalog_source DROP CONSTRAINT data_catalog_source_facts_ck;
ALTER TABLE dbo.data_catalog_source ADD CONSTRAINT data_catalog_source_facts_ck CHECK (max_facts BETWEEN 1 AND 100000);
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_facts_ck' AND definition LIKE N'%100000%')
BEGIN ROLLBACK TRANSACTION; THROW 53302, N'Validation failed: constraint not updated.', 1; END;
COMMIT TRANSACTION;
SELECT name, definition FROM sys.check_constraints WHERE name = N'data_catalog_source_facts_ck';
