/*
  KRONOSDB (PROD, NOT RUN): value maps of the data catalog (lib/data-catalog/value-maps.ts).
  First map: cost_factor (item group or GL account prefix of a document line -> cost factor),
  edited by the catalog administrator in Administración > Catálogo de datos.
  Also widens the CHECK of data_catalog_change_log.entity with 'value_map' (every edit is logged
  there, which also changes the catalog stamp so every process reloads the map).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  Rollback: 2026-12-10-data-catalog-value-map-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53311, N'KRONOSDB only.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.data_catalog_value_map', N'U') IS NULL
  CREATE TABLE dbo.data_catalog_value_map (
    id_map        INT IDENTITY(1,1) NOT NULL CONSTRAINT data_catalog_value_map_pk PRIMARY KEY,
    map_key       NVARCHAR(40)   NOT NULL,
    id_company    INT            NULL CONSTRAINT data_catalog_value_map_company_fk REFERENCES dbo.company (id_company),
    source_kind   NVARCHAR(20)   NOT NULL CONSTRAINT data_catalog_value_map_kind_ck CHECK (source_kind IN (N'item_group', N'account_prefix')),
    source_value  NVARCHAR(200)  NOT NULL,
    target_value  NVARCHAR(100)  NOT NULL,
    updated_by    NVARCHAR(255)  NOT NULL,
    updated_at    DATETIME2      NOT NULL CONSTRAINT data_catalog_value_map_updated_df DEFAULT (SYSUTCDATETIME())
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'data_catalog_value_map_company_uq' AND object_id = OBJECT_ID(N'dbo.data_catalog_value_map'))
  EXEC (N'CREATE UNIQUE INDEX data_catalog_value_map_company_uq ON dbo.data_catalog_value_map (map_key, id_company, source_kind, source_value) WHERE id_company IS NOT NULL');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'data_catalog_value_map_all_uq' AND object_id = OBJECT_ID(N'dbo.data_catalog_value_map'))
  EXEC (N'CREATE UNIQUE INDEX data_catalog_value_map_all_uq ON dbo.data_catalog_value_map (map_key, source_kind, source_value) WHERE id_company IS NULL');
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_change_log_entity_ck' AND definition NOT LIKE N'%value_map%')
BEGIN
  ALTER TABLE dbo.data_catalog_change_log DROP CONSTRAINT data_catalog_change_log_entity_ck;
  ALTER TABLE dbo.data_catalog_change_log ADD CONSTRAINT data_catalog_change_log_entity_ck CHECK (entity IN (N'source', N'field', N'row_rule', N'access', N'preview', N'value_map'));
END;
IF OBJECT_ID(N'dbo.data_catalog_value_map', N'U') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_change_log_entity_ck' AND definition LIKE N'%value_map%')
BEGIN ROLLBACK TRANSACTION; THROW 53312, N'Validation failed: table or constraint missing.', 1; END;
COMMIT TRANSACTION;
SELECT OBJECT_ID(N'dbo.data_catalog_value_map') AS value_map_table;
