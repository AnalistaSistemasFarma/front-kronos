-- ROLLBACK of 2026-12-20-technovigilance-module (TEST).
-- Turns the technovigilance public form off and removes its subprocesses and grants.
-- Keeps the category, process, fields and any received report (requests stay readable by their handlers).
-- Deploy the previous code first if the technovigilance screens must disappear.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

UPDATE pc
   SET active = 0, is_external = 0
  FROM dbo.process_category pc
 INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
 WHERE cr.category = N'Tecnovigilancia'
   AND pc.process = N'Reporte de Evento o Incidente con Dispositivo Médico (web)';

DELETE suc
  FROM dbo.subprocess_user_company suc
 INNER JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
 WHERE s.subprocess_url IN (
   N'/process/request-general/technovigilance', N'process/request-general/technovigilance',
   N'/process/request-general/technovigilance/manage', N'process/request-general/technovigilance/manage'
 );

DELETE FROM dbo.subprocess
 WHERE subprocess_url IN (
   N'/process/request-general/technovigilance', N'process/request-general/technovigilance',
   N'/process/request-general/technovigilance/manage', N'process/request-general/technovigilance/manage'
 );

IF COL_LENGTH('dbo.pharmacovigilance_email_template', 'module_key') IS NOT NULL
  EXEC (N'UPDATE dbo.pharmacovigilance_email_template SET active = 0 WHERE module_key = N''technovigilance'';');

COMMIT TRANSACTION;
