/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs the explicit authorization of the owner.
  Opens the purchase request process of ONE company (it appears in the request form of its users).
  Run after 2026-12-29-purchase-request-flow-PROD.sql, when requesters and authorizers are loaded.
  Refuses to open a company without requesters or with nobody able to authorize.
  To close it again: set @open = 0. Requests in progress are not affected.
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB' THROW 53611, N'Unexpected database.', 1;

DECLARE @company INT = NULL; -- required: company id
DECLARE @open BIT = 1;

DECLARE @process INT = (SELECT id_process_category_auth FROM dbo.purchase_company_config WHERE id_company = @company);
IF @process IS NULL THROW 53612, N'Set @company to a company with purchase configuration.', 1;
IF @open = 1 AND NOT EXISTS (
  SELECT 1 FROM dbo.company_user cu
    JOIN dbo.subprocess_user_company s ON s.id_company_user = cu.id_company_user
    JOIN dbo.subprocess sp ON sp.id_subprocess = s.id_subprocess AND sp.subprocess_url = N'/process/purchases/manage'
   WHERE cu.id_company = @company AND cu.id_user_sapsend IS NOT NULL AND cu.id_department_sapsend IS NOT NULL)
  THROW 53613, N'The company has no requesters loaded.', 1;
IF @open = 1 AND NOT EXISTS (
  SELECT 1 FROM dbo.user_types_authorization ut
    JOIN dbo.task_process_category t ON t.type_authorization = ut.type_authorization AND t.id_process_category = @process AND t.is_authorization = 1
    JOIN dbo.company_user cu ON cu.id_user = ut.id_user AND cu.id_company = @company)
  THROW 53614, N'The company has no authorizers loaded.', 1;

UPDATE dbo.process_category SET active = @open WHERE id = @process;
SELECT id, process, active FROM dbo.process_category WHERE id = @process;
