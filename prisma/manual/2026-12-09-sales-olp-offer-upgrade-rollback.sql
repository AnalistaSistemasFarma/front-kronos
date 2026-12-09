/*
  Rollback of 2026-12-09-sales-olp-offer-upgrade-PROD.sql: links OLP back to the old offer process,
  restores valida_precio = 0, reactivates the old process and deactivates the new one (kept for its history).
  Set @newOffer to the id printed in the AFTER select of the PROD script.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
IF DB_NAME() <> N'KRONOSDB'
  THROW 51630, N'Unexpected database. Nothing was changed.', 1;

DECLARE @company INT = 3, @oldOffer INT = 370, @newOffer INT = NULL;  -- FILL @newOffer.
IF @newOffer IS NULL THROW 51631, N'@newOffer is empty. Nothing was changed.', 1;

BEGIN TRAN;
UPDATE dbo.sales_company_config SET id_process_category_oferta = @oldOffer, valida_precio = 0 WHERE id_company = @company AND id_process_category_oferta = @newOffer;
UPDATE dbo.process_category SET active = 1 WHERE id = @oldOffer;
UPDATE dbo.process_category SET active = 0 WHERE id = @newOffer;
COMMIT TRAN;

SELECT id_company, valida_precio, id_process_category_oferta FROM dbo.sales_company_config WHERE id_company = @company;
