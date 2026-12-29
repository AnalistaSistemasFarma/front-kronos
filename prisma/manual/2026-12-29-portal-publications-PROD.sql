-- PROD (KRONOSDB). Only with the release approval.
-- Portal publications: documents SynerLink publishes to a third party of the portal (first case:
-- Fondo Nacional de Estupefacientes), in folders contract → lot. The files stay in the request
-- (OneDrive); these tables only say what is published, to whom, and the third party's review.
-- Also adds the menu permission to publish (granted to NOBODY: enable it per user in Users).
-- Additive and idempotent. Rollback: 2026-12-29-portal-publications-rollback.sql
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;

IF DB_NAME() <> N'KRONOSDB'
  THROW 51460, N'Wrong database: this script only runs on KRONOSDB (production).', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.portal_publication', N'U') IS NULL
    CREATE TABLE dbo.portal_publication (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_portal_publication PRIMARY KEY,
      target_company NVARCHAR(40) NOT NULL,
      target_card_code NVARCHAR(50) NOT NULL,
      contract NVARCHAR(120) NOT NULL,
      lot NVARCHAR(120) NOT NULL,
      id_request_general INT NOT NULL,
      file_id NVARCHAR(200) NOT NULL,
      file_name NVARCHAR(400) NOT NULL,
      published_by NVARCHAR(255) NOT NULL,
      published_at DATETIME2(0) NOT NULL CONSTRAINT DF_portal_publication_published DEFAULT (SYSUTCDATETIME()),
      revoked_by NVARCHAR(255) NULL,
      revoked_at DATETIME2(0) NULL,
      review_state NVARCHAR(20) NOT NULL CONSTRAINT DF_portal_publication_review DEFAULT (N'pending'),
      review_note NVARCHAR(1000) NULL,
      reviewed_by NVARCHAR(200) NULL,
      reviewed_at DATETIME2(0) NULL,
      CONSTRAINT CK_portal_publication_review CHECK (review_state IN (N'pending', N'received', N'approved', N'observed'))
    );
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_portal_publication_active_file' AND object_id = OBJECT_ID(N'dbo.portal_publication'))
    EXEC (N'CREATE UNIQUE INDEX UX_portal_publication_active_file ON dbo.portal_publication (target_company, target_card_code, file_id) WHERE revoked_at IS NULL');
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_portal_publication_target' AND object_id = OBJECT_ID(N'dbo.portal_publication'))
    CREATE INDEX IX_portal_publication_target ON dbo.portal_publication (target_company, target_card_code, revoked_at);
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_portal_publication_request' AND object_id = OBJECT_ID(N'dbo.portal_publication'))
    CREATE INDEX IX_portal_publication_request ON dbo.portal_publication (id_request_general);

  IF OBJECT_ID(N'dbo.portal_publication_review', N'U') IS NULL
    CREATE TABLE dbo.portal_publication_review (
      id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_portal_publication_review PRIMARY KEY,
      id_portal_publication INT NOT NULL
        CONSTRAINT FK_portal_publication_review_publication REFERENCES dbo.portal_publication (id),
      review_state NVARCHAR(20) NOT NULL,
      review_note NVARCHAR(1000) NULL,
      reviewed_by NVARCHAR(200) NOT NULL,
      reviewed_at DATETIME2(0) NOT NULL CONSTRAINT DF_portal_publication_review_at DEFAULT (SYSUTCDATETIME())
    );

  /* Publish permission, under the same menu process as the clarification module. */
  DECLARE @ModuleUrl NVARCHAR(255) = N'/process/export-po-clarification';
  DECLARE @PublishUrl NVARCHAR(255) = N'/process/export-po-clarification/publish';
  DECLARE @ProcessId INT = (SELECT TOP 1 id_process FROM dbo.subprocess WHERE subprocess_url = @ModuleUrl);
  IF @ProcessId IS NULL
    SET @ProcessId = (SELECT TOP 1 id_process FROM dbo.process WHERE process = N'Solicitudes' ORDER BY id_process);
  IF @ProcessId IS NULL
    THROW 51461, N'Run 2026-12-15-export-po-clarification-permission.sql first (menu process not found).', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = @PublishUrl)
    INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url)
    VALUES (N'Aclaración exterior · Publicar al Fondo Nacional', @ProcessId, @PublishUrl);

  /* Checks before commit. */
  IF OBJECT_ID(N'dbo.portal_publication', N'U') IS NULL OR OBJECT_ID(N'dbo.portal_publication_review', N'U') IS NULL
    THROW 51462, N'Tables were not created.', 1;
  IF (SELECT COUNT(*) FROM dbo.subprocess WHERE subprocess_url = @PublishUrl) <> 1
    THROW 51463, N'Expected exactly one publish permission subprocess.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;

SELECT DB_NAME() AS db,
       (SELECT COUNT(*) FROM dbo.portal_publication) AS publications,
       (SELECT COUNT(*) FROM dbo.subprocess_user_company suc JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess
         WHERE s.subprocess_url = N'/process/export-po-clarification/publish') AS publish_grants;
