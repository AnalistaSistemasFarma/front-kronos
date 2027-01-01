/*
  Meditrack (6) and Kelab (9) sell only by direct order and have no price authorization (Nicolas Rojas, 2026-12-09).
  - valida_precio = 0.
  - The offer pointer goes to the direct order process (lib/sales/companyConfig.ts: companies that only sell
    direct use the direct process as their offer flow), so "Enviar a autorización" also creates the order
    without authorizations. The inactive offer processes (404, 411) stay as they are.
  Guard DB_NAME() = 'KRONOSDB'. Reversal at the end of this file (commented).
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
IF DB_NAME() <> N'KRONOSDB' THROW 51650, N'Unexpected database. Nothing was changed.', 1;

SELECT N'BEFORE' AS moment, id_company, valida_precio, id_process_category_oferta, id_process_category_directa
FROM dbo.sales_company_config WHERE id_company IN (6, 9);

BEGIN TRAN;
UPDATE dbo.sales_company_config
SET valida_precio = 0, id_process_category_oferta = id_process_category_directa
WHERE id_company IN (6, 9) AND id_process_category_directa IS NOT NULL;
COMMIT TRAN;

SELECT N'AFTER' AS moment, id_company, valida_precio, id_process_category_oferta, id_process_category_directa
FROM dbo.sales_company_config WHERE id_company IN (6, 9);

/* Reversal (production values before this script):
UPDATE dbo.sales_company_config SET valida_precio = 1, id_process_category_oferta = 404 WHERE id_company = 6;
UPDATE dbo.sales_company_config SET valida_precio = 1, id_process_category_oferta = 411 WHERE id_company = 9;
*/
