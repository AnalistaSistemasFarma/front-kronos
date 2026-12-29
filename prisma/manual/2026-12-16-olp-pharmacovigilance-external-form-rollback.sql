-- ROLLBACK of 2026-12-16-olp-pharmacovigilance-external-form (PROD).
-- Deactivates the OneLATAM Pharma public form (the public URL answers 404) and removes the
-- module grants for that company. Keeps the rows so existing requests stay readable.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DECLARE @company INT = (SELECT TOP 1 id_company FROM dbo.company WHERE company LIKE N'ONELATAMPHARMA%' ORDER BY id_company);

DECLARE @proc INT = (
  SELECT TOP 1 pc.id
  FROM dbo.process_category pc
  INNER JOIN dbo.company_category_request ccr ON ccr.id_category_request = pc.id_category_request AND ccr.id_company = @company
  INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
  WHERE cr.category = N'Farmacovigilancia' AND pc.process = N'Reporte de Evento Adverso (web)'
  ORDER BY pc.id
);

IF @proc IS NOT NULL
BEGIN
  UPDATE dbo.process_category SET active = 0, is_external = 0 WHERE id = @proc;

  DELETE suc
  FROM dbo.subprocess_user_company suc
  INNER JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
  INNER JOIN dbo.company_user cu ON cu.id_company_user = suc.id_company_user
  WHERE cu.id_company = @company
    AND s.subprocess_url IN (N'/process/request-general/pharmacovigilance', N'/process/request-general/pharmacovigilance/manage');
END

COMMIT TRANSACTION;
