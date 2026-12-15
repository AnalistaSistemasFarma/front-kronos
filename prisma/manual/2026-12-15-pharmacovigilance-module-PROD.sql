-- PROD (KRONOSDB). Same script as TEST.
-- Expected marked categories in production: 107 (FARMALOGICA S.A.) and 108 (LABORATORIOS RYAN).
-- Pharmacovigilance requests module:
--   1. category_request.module_key marks the categories whose requests live in a dedicated module.
--   2. The pharmacovigilance categories (external "Reporte de Evento Adverso (web)" process) get
--      module_key = 'pharmacovigilance'. Matched by name, not by id.
--   3. Two subprocesses under the "Solicitudes" process:
--        /process/request-general/pharmacovigilance          (view: hub card)
--        /process/request-general/pharmacovigilance/manage   (export marker, hidden in the hub)
--   4. Initial grant for the pilot user in every company that has a marked category.
-- Idempotent. Run BEFORE deploying the code that reads module_key.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF COL_LENGTH('dbo.category_request', 'module_key') IS NULL
  EXEC (N'ALTER TABLE dbo.category_request ADD module_key NVARCHAR(50) NULL;');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_category_request_module_key' AND object_id = OBJECT_ID(N'dbo.category_request'))
  EXEC (N'CREATE INDEX IX_category_request_module_key ON dbo.category_request (module_key) WHERE module_key IS NOT NULL;');

EXEC (N'
UPDATE cr
   SET module_key = N''pharmacovigilance''
  FROM dbo.category_request cr
 WHERE cr.category = N''Farmacovigilancia''
   AND EXISTS (
     SELECT 1 FROM dbo.process_category pc
      WHERE pc.id_category_request = cr.id
        AND pc.is_external = 1
        AND pc.process = N''Reporte de Evento Adverso (web)''
   );
');

DECLARE @requestsProcess INT = (SELECT TOP 1 id_process FROM dbo.[process] WHERE process = N'Solicitudes' ORDER BY id_process);
IF @requestsProcess IS NULL THROW 53140, N'Process "Solicitudes" not found.', 1;

IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url IN (N'/process/request-general/pharmacovigilance', N'process/request-general/pharmacovigilance'))
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
  VALUES (N'Solicitudes Farmacovigilancia', @requestsProcess, N'/process/request-general/pharmacovigilance');

IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url IN (N'/process/request-general/pharmacovigilance/manage', N'process/request-general/pharmacovigilance/manage'))
  INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
  VALUES (N'Gestionar farmacovigilancia', @requestsProcess, N'/process/request-general/pharmacovigilance/manage');

-- Pilot grant: the requester asked that reports reach him first for testing.
DECLARE @pilotEmail NVARCHAR(255) = N'juan.fonseca@gsslatam.com';

EXEC sp_executesql N'
INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT s.id_subprocess, cu.id_company_user
  FROM dbo.subprocess s
 CROSS JOIN dbo.company_user cu
 INNER JOIN dbo.[user] u ON u.id = cu.id_user
 WHERE s.subprocess_url IN (N''/process/request-general/pharmacovigilance'', N''/process/request-general/pharmacovigilance/manage'')
   AND LOWER(LTRIM(RTRIM(u.email))) = LOWER(@email)
   AND cu.id_company IN (
     SELECT ccr.id_company
       FROM dbo.company_category_request ccr
       INNER JOIN dbo.category_request cr ON cr.id = ccr.id_category_request
      WHERE cr.module_key = N''pharmacovigilance''
   )
   AND NOT EXISTS (
     SELECT 1 FROM dbo.subprocess_user_company x
      WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user
   );
', N'@email NVARCHAR(255)', @email = @pilotEmail;

COMMIT TRANSACTION;

-- Verification: marked categories, subprocesses and grants.
EXEC (N'
SELECT cr.id AS category_id, cr.category, cr.module_key, c.company
  FROM dbo.category_request cr
  LEFT JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
  LEFT JOIN dbo.company c ON c.id_company = ccr.id_company
 WHERE cr.module_key IS NOT NULL;
');

SELECT s.id_subprocess, s.subprocess, s.subprocess_url, u.email, c.company
  FROM dbo.subprocess s
  LEFT JOIN dbo.subprocess_user_company suc ON suc.id_subprocess = s.id_subprocess
  LEFT JOIN dbo.company_user cu ON cu.id_company_user = suc.id_company_user
  LEFT JOIN dbo.[user] u ON u.id = cu.id_user
  LEFT JOIN dbo.company c ON c.id_company = cu.id_company
 WHERE s.subprocess_url LIKE N'%/request-general/pharmacovigilance%'
 ORDER BY s.subprocess, c.company;
