/*
  MANUAL STEP (PROD) — Projects: logo per project. 2026-12-03.
  DATABASE: KRONOSDB (the script stops on any other database).

  WHAT IT IS: each project can have a logo (PNG, JPEG or WebP, max 256 KB, square, resized in the
  browser before upload). It is chosen when the project is created and can be changed or removed
  later by the project owner. It shows up in the header quick-access bubble, the project cards and
  the project header. Without a logo, the project initials are shown.

  WHAT IT DOES (idempotent; it only creates what is missing):
    NEW table chat_project_logo (one row per project, deleted with the project). It is a separate
    table so the project list never loads the image bytes: the list only reads updated_at as the
    logo version and the image is served by GET /api/proyectos/[id]/logo.

  ORDER: BEFORE the code. Without this table the projects still work (no logos, initials only) and
  uploading a logo answers that the script is missing.
  BEFORE: COPY_ONLY backup of the database. HOW TO RUN: SSMS (F5). ONLY in the authorized release window, after validating it in TEST.
  ROLLBACK: prisma/manual/2026-12-03-project-logo-rollback.sql
*/

SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() NOT IN (N'KRONOSDB')
  THROW 53022, N'Unexpected database: this script is only for KRONOSDB.', 1;

SET XACT_ABORT ON;

IF OBJECT_ID(N'dbo.chat_project', N'U') IS NULL
  THROW 53021, N'The chat_project table is missing: the Projects module scripts must run first.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.chat_project_logo', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[chat_project_logo] (
    [id_project] INT NOT NULL,
    -- image/png, image/jpeg or image/webp (checked by its first bytes, not by the file name).
    [content_type] NVARCHAR(20) NOT NULL,
    -- Max 256 KB (checked by the API).
    [image] VARBINARY(MAX) NOT NULL,
    [updated_by] NVARCHAR(320) NOT NULL,
    [updated_at] DATETIME2 NOT NULL CONSTRAINT [chat_project_logo_updated_at_df] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [chat_project_logo_pkey] PRIMARY KEY CLUSTERED ([id_project]),
    CONSTRAINT [chat_project_logo_project_fkey] FOREIGN KEY ([id_project])
      REFERENCES [dbo].[chat_project]([id_project]) ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT [chat_project_logo_content_type_ck] CHECK ([content_type] IN (N'image/png', N'image/jpeg', N'image/webp')),
    CONSTRAINT [chat_project_logo_size_ck] CHECK (DATALENGTH([image]) BETWEEN 1 AND 262144)
  );
END;

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database],
       OBJECT_ID(N'dbo.chat_project_logo', N'U') AS logo_table,
       (SELECT COUNT(*) FROM [dbo].[chat_project_logo]) AS logos;
