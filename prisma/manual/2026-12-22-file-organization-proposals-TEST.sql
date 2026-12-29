-- TEST (KRONOSDB_PRUEBAS). Same script for TEST and PROD.
-- Agents propose how to organize the project files (project 88): the CHECK of
-- chat_project_proposal also accepts the kind 'files_organize'.
-- Idempotent. It only widens the CHECK: no row changes.
-- Run it BEFORE deploying the code. Rollback: 2026-12-22-file-organization-proposals-rollback.sql

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB_PRUEBAS', N'kronos_ci') BEGIN RAISERROR(N'Wrong database: run this script on KRONOSDB_PRUEBAS', 16, 1); RETURN; END
BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'chat_project_proposal_valores_ck' AND definition LIKE N'%''files[_]organize''%') -- english-check-ignore: legacy constraint name
BEGIN
  IF OBJECT_ID(N'dbo.chat_project_proposal_valores_ck', N'C') IS NOT NULL -- english-check-ignore: legacy constraint name
    ALTER TABLE dbo.chat_project_proposal DROP CONSTRAINT chat_project_proposal_valores_ck; -- english-check-ignore: legacy constraint name
  ALTER TABLE dbo.chat_project_proposal WITH CHECK ADD CONSTRAINT chat_project_proposal_valores_ck -- english-check-ignore: legacy constraint name
    CHECK (kind IN (N'tarea_crear', N'tarea_editar', N'solicitud_vincular', N'solicitud_desvincular', N'conversacion_crear', N'miembro_invitar', N'files_organize') -- english-check-ignore: legacy values
      AND status IN (N'pendiente', N'ejecutando', N'confirmada', N'rechazada', N'vencida', N'fallida') -- english-check-ignore: legacy values
      AND source IN (N'puente', N'mcp')); -- english-check-ignore: legacy values
END

COMMIT TRANSACTION;

SELECT name, is_not_trusted FROM sys.check_constraints WHERE name = N'chat_project_proposal_valores_ck' AND definition LIKE N'%''files[_]organize''%'; -- english-check-ignore: legacy constraint name
