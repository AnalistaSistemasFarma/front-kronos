-- ROLLBACK of 2026-12-20-technovigilance-module (TEST).
-- Turns the technovigilance public form off and removes its subprocesses and grants.
-- Keeps the process, fields and any received report (requests stay readable by their handlers).
-- The category is re-tagged as pharmacovigilance: the previous code only hides module_key = pharmacovigilance
-- from the general request lists, so a technovigilance tag would expose the received reports (patient data)
-- in Solicitudes generales once the previous code is deployed.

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

UPDATE dbo.category_request
   SET module_key = N'pharmacovigilance'
 WHERE module_key = N'technovigilance';

IF COL_LENGTH('dbo.pharmacovigilance_email_template', 'module_key') IS NOT NULL
  EXEC (N'UPDATE dbo.pharmacovigilance_email_template SET active = 0 WHERE module_key = N''technovigilance'';');

COMMIT TRANSACTION;
