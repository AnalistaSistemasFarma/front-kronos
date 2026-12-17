/*
  Sales: service codes (10 digits), site selection and automatic discounts on sales offers. PROD. 2026-12-17.
  DATABASE: KRONOSDB only (stops on any other database). Run it BEFORE the deploy (the blue-green check needs the objects).

  WHAT IT DOES (additive and idempotent; it does not delete or change existing rows except the flag below):
    1. dbo.sales_company_config: two columns.
         service_coding_enabled BIT NOT NULL DEFAULT 0  -> the offer form shows the site, builds the code and
                                                          applies the discount table. Off for every company.
         service_type_rule NVARCHAR(100) NULL            -> category to type rule, for example '10=1;*=2'.
    2. dbo.sales_service_discount: approved discounts by company, client code and category (NULL = all).
       Status pending -> active (approved by a second person) -> inactive. Only active rows apply.
    3. dbo.sales_service_discount_log: audit of every create / approve / deactivate.
    4. Permission subprocess /process/sales/service-coding under the sales process. It is not granted here.
    5. Turns the flag on ONLY for the company named MEDITRACK, with the rule '10=1;*=2'.

  Every batch: XACT_ABORT, LOCK_TIMEOUT, its own transaction, automatic check, COMMIT or ROLLBACK + THROW.
  Client and site codes live in SAP (Additional ID / Address name 2); this script does not touch SAP.
  ROLLBACK: 2026-12-17-sales-service-coding-rollback.sql
*/
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB') THROW 51700, N'Unexpected database for this script.', 1;
IF OBJECT_ID(N'dbo.sales_company_config', N'U') IS NULL THROW 51701, N'Missing table dbo.sales_company_config.', 1;
BEGIN TRANSACTION;
IF COL_LENGTH(N'dbo.sales_company_config', N'service_coding_enabled') IS NULL
  ALTER TABLE dbo.sales_company_config ADD service_coding_enabled BIT NOT NULL CONSTRAINT sales_company_config_service_coding_df DEFAULT 0;
IF COL_LENGTH(N'dbo.sales_company_config', N'service_type_rule') IS NULL
  ALTER TABLE dbo.sales_company_config ADD service_type_rule NVARCHAR(100) NULL;

IF OBJECT_ID(N'dbo.sales_service_discount', N'U') IS NULL
  CREATE TABLE dbo.sales_service_discount (
    id               INT IDENTITY(1,1) NOT NULL CONSTRAINT sales_service_discount_pk PRIMARY KEY,
    id_company       INT            NOT NULL,
    client_code      NVARCHAR(2)    NOT NULL,
    category         NVARCHAR(2)    NULL,
    discount_percent DECIMAL(5,2)   NOT NULL CONSTRAINT sales_service_discount_percent_ck CHECK (discount_percent > 0 AND discount_percent <= 100),
    valid_from       DATE           NOT NULL,
    valid_to         DATE           NULL,
    status           NVARCHAR(10)   NOT NULL CONSTRAINT sales_service_discount_status_df DEFAULT N'pending'
                                    CONSTRAINT sales_service_discount_status_ck CHECK (status IN (N'pending', N'active', N'inactive')),
    approved_by      NVARCHAR(150)  NOT NULL,
    notes            NVARCHAR(300)  NULL,
    created_by       NVARCHAR(50)   NULL,
    created_at       DATETIME2      NOT NULL CONSTRAINT sales_service_discount_created_df DEFAULT SYSUTCDATETIME(),
    activated_by     NVARCHAR(50)   NULL,
    activated_at     DATETIME2      NULL,
    deactivated_by   NVARCHAR(50)   NULL,
    deactivated_at   DATETIME2      NULL,
    CONSTRAINT sales_service_discount_dates_ck CHECK (valid_to IS NULL OR valid_to >= valid_from),
    CONSTRAINT sales_service_discount_codes_ck CHECK (client_code LIKE N'[0-9][0-9]' AND (category IS NULL OR category LIKE N'[0-9][0-9]'))
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'sales_service_discount_lookup_idx' AND object_id = OBJECT_ID(N'dbo.sales_service_discount'))
  CREATE NONCLUSTERED INDEX sales_service_discount_lookup_idx ON dbo.sales_service_discount (id_company, client_code, status) INCLUDE (category, discount_percent, valid_from, valid_to);

IF OBJECT_ID(N'dbo.sales_service_discount_log', N'U') IS NULL
  CREATE TABLE dbo.sales_service_discount_log (
    id          INT IDENTITY(1,1) NOT NULL CONSTRAINT sales_service_discount_log_pk PRIMARY KEY,
    id_discount INT            NOT NULL,
    id_company  INT            NOT NULL,
    action      NVARCHAR(20)   NOT NULL,
    detail      NVARCHAR(MAX)  NULL,
    id_user     NVARCHAR(50)   NULL,
    user_email  NVARCHAR(150)  NULL,
    created_at  DATETIME2      NOT NULL CONSTRAINT sales_service_discount_log_created_df DEFAULT SYSUTCDATETIME()
  );
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'sales_service_discount_log_discount_idx' AND object_id = OBJECT_ID(N'dbo.sales_service_discount_log'))
  CREATE NONCLUSTERED INDEX sales_service_discount_log_discount_idx ON dbo.sales_service_discount_log (id_discount);

DECLARE @process INT = (SELECT TOP 1 id_process FROM dbo.subprocess WHERE subprocess_url = N'/process/sales' ORDER BY id_subprocess);
IF @process IS NULL BEGIN ROLLBACK TRANSACTION; THROW 51702, N'Missing subprocess /process/sales (sales process).', 1; END
IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/sales/service-coding')
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Ventas · Configuración Meditrack', @process, N'/process/sales/service-coding');

IF COL_LENGTH(N'dbo.sales_company_config', N'service_coding_enabled') IS NULL
   OR OBJECT_ID(N'dbo.sales_service_discount', N'U') IS NULL OR OBJECT_ID(N'dbo.sales_service_discount_log', N'U') IS NULL
   OR (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = N'/process/sales/service-coding') <> 1
BEGIN ROLLBACK TRANSACTION; THROW 51703, N'Check failed after the schema changes: rolled back.', 1; END
COMMIT TRANSACTION;
GO

-- Flag on for the MEDITRACK company only (dynamic SQL: the column was added in the previous batch).
SET XACT_ABORT ON; SET NOCOUNT ON; SET LOCK_TIMEOUT 5000;
DECLARE @meditrack INT = (SELECT id_company FROM dbo.company WHERE UPPER(LTRIM(RTRIM(company))) = N'MEDITRACK');
IF @meditrack IS NULL THROW 51704, N'Company MEDITRACK not found.', 1;
IF NOT EXISTS (SELECT 1 FROM dbo.sales_company_config WHERE id_company = @meditrack) THROW 51705, N'MEDITRACK has no sales_company_config row.', 1;
BEGIN TRANSACTION;
EXEC sp_executesql N'UPDATE dbo.sales_company_config SET service_coding_enabled = 1, service_type_rule = COALESCE(service_type_rule, N''10=1;*=2'') WHERE id_company = @c;', N'@c INT', @c = @meditrack;
DECLARE @on INT, @others INT;
EXEC sp_executesql N'SELECT @on = SUM(CASE WHEN id_company = @c AND service_coding_enabled = 1 THEN 1 ELSE 0 END), @others = SUM(CASE WHEN id_company <> @c AND service_coding_enabled = 1 THEN 1 ELSE 0 END) FROM dbo.sales_company_config;',
  N'@c INT, @on INT OUTPUT, @others INT OUTPUT', @c = @meditrack, @on = @on OUTPUT, @others = @others OUTPUT;
IF @on <> 1 OR @others <> 0 BEGIN ROLLBACK TRANSACTION; THROW 51706, N'Flag check failed (only MEDITRACK must be on): rolled back.', 1; END
COMMIT TRANSACTION;
GO

SELECT c.id_company, co.company, c.allow_line_discount, c.service_coding_enabled, c.service_type_rule
FROM dbo.sales_company_config c JOIN dbo.company co ON co.id_company = c.id_company ORDER BY c.id_company;
SELECT id_subprocess, subprocess, id_process, subprocess_url FROM dbo.subprocess WHERE subprocess_url = N'/process/sales/service-coding';
SELECT @@TRANCOUNT AS open_transactions;
