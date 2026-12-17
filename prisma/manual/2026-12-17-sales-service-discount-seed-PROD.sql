/*
  Seed: discount table of the MEDITRACK company (table sent by the customer on 2026-12-04). PROD. 2026-12-17.
  PROD: rows are inserted PENDING; the authorized person approves them in Ventas · Configuración Meditrack. Idempotent (same client, category and percent).
    01 cat 10 15 %; 02 all 10 %; 03 cat 10 15 %; 04 all 10 %; 05 cat 07 8 %, cat 01 8 %, cat 10 8 %, cat 02 15 %; 06 none.
  Requires 2026-12-17-sales-service-coding-PROD.sql. ROLLBACK: delete the rows with notes = N'seed-2026-12-17'.
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB') THROW 51720, N'Unexpected database for this script.', 1;
IF OBJECT_ID(N'dbo.sales_service_discount', N'U') IS NULL THROW 51721, N'Run 2026-12-17-sales-service-coding first.', 1;
DECLARE @c INT = (SELECT id_company FROM dbo.company WHERE UPPER(LTRIM(RTRIM(company))) = N'MEDITRACK');
IF @c IS NULL THROW 51722, N'Company MEDITRACK not found.', 1;
DECLARE @status NVARCHAR(10) = N'pending';
DECLARE @seed TABLE (client_code NVARCHAR(2), category NVARCHAR(2) NULL, pct DECIMAL(5,2));
INSERT INTO @seed VALUES (N'01', N'10', 15), (N'02', NULL, 10), (N'03', N'10', 15), (N'04', NULL, 10),
                         (N'05', N'07', 8), (N'05', N'01', 8), (N'05', N'10', 8), (N'05', N'02', 15);
BEGIN TRANSACTION;
INSERT INTO dbo.sales_service_discount (id_company, client_code, category, discount_percent, valid_from, valid_to, status, approved_by, notes, created_by, activated_at)
SELECT @c, s.client_code, s.category, s.pct, '2026-01-01', NULL, @status, N'Representante legal de Meditrack (tabla de descuentos del 2026-12-04)', N'seed-2026-12-17', NULL,
       CASE WHEN @status = N'active' THEN SYSUTCDATETIME() END
FROM @seed s
WHERE NOT EXISTS (SELECT 1 FROM dbo.sales_service_discount d WHERE d.id_company = @c AND d.client_code = s.client_code
                  AND ISNULL(d.category, N'') = ISNULL(s.category, N'') AND d.discount_percent = s.pct AND d.status <> N'inactive');
INSERT INTO dbo.sales_service_discount_log (id_discount, id_company, action, detail, id_user, user_email)
SELECT d.id, d.id_company, N'seed', N'{"source":"customer table 2026-12-04"}', NULL, NULL
FROM dbo.sales_service_discount d WHERE d.id_company = @c AND d.notes = N'seed-2026-12-17'
  AND NOT EXISTS (SELECT 1 FROM dbo.sales_service_discount_log l WHERE l.id_discount = d.id AND l.action = N'seed');
IF (SELECT COUNT(*) FROM dbo.sales_service_discount WHERE id_company = @c AND notes = N'seed-2026-12-17' AND status <> N'inactive') <> 8
BEGIN ROLLBACK TRANSACTION; THROW 51723, N'Expected 8 seeded discounts: rolled back.', 1; END
COMMIT TRANSACTION;
GO
SELECT id, client_code, category, discount_percent, valid_from, valid_to, status FROM dbo.sales_service_discount ORDER BY client_code, category;
SELECT @@TRANCOUNT AS open_transactions;
