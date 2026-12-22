-- ROLLBACK of 2026-12-22-file-organization-proposals (TEST or PROD).
-- Run only after the previous version of the code is active. No row is deleted: the pending file
-- proposals expire and the decided ones stay as history (that is why the CHECK is added WITH NOCHECK).

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB', N'KRONOSDB_PRUEBAS', N'kronos_ci') BEGIN RAISERROR(N'Wrong database', 16, 1); RETURN; END
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_proposal_valores_ck' AND definition LIKE N'%''files[_]organize''%') -- english-check-ignore: legacy constraint name
BEGIN
  UPDATE dbo.chat_project_proposal SET status = N'vencida', decided_at = SYSUTCDATETIME() -- english-check-ignore: legacy value
    WHERE kind = N'files_organize' AND status IN (N'pendiente', N'ejecutando'); -- english-check-ignore: legacy values
  ALTER TABLE dbo.chat_project_proposal DROP CONSTRAINT chat_project_proposal_valores_ck; -- english-check-ignore: legacy constraint name
  ALTER TABLE dbo.chat_project_proposal WITH NOCHECK ADD CONSTRAINT chat_project_proposal_valores_ck -- english-check-ignore: legacy constraint name
    CHECK (kind IN (N'tarea_crear', N'tarea_editar', N'solicitud_vincular', N'solicitud_desvincular', N'conversacion_crear', N'miembro_invitar') -- english-check-ignore: legacy values
      AND status IN (N'pendiente', N'ejecutando', N'confirmada', N'rechazada', N'vencida', N'fallida') -- english-check-ignore: legacy values
      AND source IN (N'puente', N'mcp')); -- english-check-ignore: legacy values
END

COMMIT TRANSACTION;
