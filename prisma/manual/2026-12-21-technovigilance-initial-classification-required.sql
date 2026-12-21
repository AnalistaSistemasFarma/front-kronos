-- TEST and PROD (KRONOSDB_PRUEBAS / KRONOSDB).
-- Technovigilance public form: «Clasificación inicial del reporte» becomes required (every option matters:
-- the team needs the reporter's initial classification to route the case). Only for databases where
-- 2026-12-20-technovigilance-module already ran (the PROD and TEST seeds now create it required).
-- Idempotent. Rollback: same UPDATE with required = 0.

SET XACT_ABORT ON;
BEGIN TRANSACTION;

UPDATE f
   SET required = 1
  FROM dbo.process_form_field f
 INNER JOIN dbo.process_category pc ON pc.id = f.id_process_category
 INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
 WHERE cr.category = N'Tecnovigilancia'
   AND pc.process = N'Reporte de Evento o Incidente con Dispositivo Médico (web)'
   AND f.field_label = N'Clasificación inicial del reporte'
   AND f.active = 1;

SELECT @@ROWCOUNT AS fields_updated;

COMMIT TRANSACTION;
