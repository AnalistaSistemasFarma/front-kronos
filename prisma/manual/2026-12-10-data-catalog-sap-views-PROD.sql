/*
  KRONOSDB (PROD, NOT RUN): data_catalog_source.origin_type also accepts 'sap_view' (views ALREADY exposed to the
  SAP Service Layer, read with GET view.svc/<Name>; SynerLink never creates nor registers SAP objects).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK+THROW.
  Rollback: the same CHECK without 'sap_view' (only when no source uses it).
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53341, N'KRONOSDB only.', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck' AND definition NOT LIKE N'%sap_view''%')
BEGIN
  ALTER TABLE dbo.data_catalog_source DROP CONSTRAINT data_catalog_source_origin_type_ck;
  ALTER TABLE dbo.data_catalog_source ADD CONSTRAINT data_catalog_source_origin_type_ck CHECK (origin_type IN (N'sql_view', N'sap_documents', N'sap_view'));
END;
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck' AND definition LIKE N'%sap_view''%')
BEGIN ROLLBACK TRANSACTION; THROW 53342, N'Validation failed: constraint not updated.', 1; END;
COMMIT TRANSACTION;
SELECT definition FROM sys.check_constraints WHERE name = N'data_catalog_source_origin_type_ck';
