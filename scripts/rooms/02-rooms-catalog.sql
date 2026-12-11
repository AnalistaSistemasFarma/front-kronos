/*
  Rooms module (/process/salas) — sites and room catalog. 2026-12-11.
  Request of Cristian Baldión (SynerLink project «MÓDULO DE SALAS»).

  1. Creates (if missing) the catalog tables:
       dbo.room_site   sites (sedes)
       dbo.room        rooms (soft delete with is_active = 0)
     The first time the module reads an EMPTY dbo.room it imports the rooms of
     SALAS_ROOMS under «Sede principal», so nothing has to be loaded by hand.
  2. Creates (if missing) the three module subprocesses (same as 01-rooms-permissions.sql).
  3. Grants the menu entry «Salas» (/process/salas) to Nicolás Rivera and
     Cristian Baldión in all their companies. Their administrator role
     (create/delete rooms, cancel any meeting) is fixed in code
     (lib/rooms/managers.ts); nobody else can get it from the database.

  Safety (rule of 2026-11-25): SET XACT_ABORT ON, LOCK_TIMEOUT 5000, one
  transaction that ends in COMMIT or ROLLBACK in this same batch, automatic
  validation (ROLLBACK + THROW if counts do not match). Idempotent.
  Checks the database first. Rollback script at the end (commented).

  Run by the authorized operator (Nicolás Rivera or Cristian Baldión; in the
  production release, Orus with Nicolás's OK).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

DECLARE @expected_db sysname = N'KRONOSDB_PRUEBAS';   -- production: N'KRONOSDB'
DECLARE @process_name nvarchar(200) = N'Administración';

DECLARE @current_db sysname = DB_NAME();
IF @current_db <> @expected_db
BEGIN
  RAISERROR(N'Wrong database: %s (expected %s). Nothing was changed.', 16, 1, @current_db, @expected_db);
  RETURN;
END;

BEGIN TRY
  BEGIN TRAN;

  /* 1. Catalog tables ------------------------------------------------------ */
  IF OBJECT_ID(N'dbo.room_site', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.room_site (
      id_room_site int IDENTITY(1,1) NOT NULL CONSTRAINT PK_room_site PRIMARY KEY,
      name         nvarchar(120) NOT NULL CONSTRAINT UQ_room_site_name UNIQUE,
      created_at   datetime2(0)  NOT NULL CONSTRAINT DF_room_site_created_at DEFAULT SYSUTCDATETIME(),
      created_by   nvarchar(320) NOT NULL
    );
  END;

  IF OBJECT_ID(N'dbo.room', N'U') IS NULL
  BEGIN
    CREATE TABLE dbo.room (
      id_room      int IDENTITY(1,1) NOT NULL CONSTRAINT PK_room PRIMARY KEY,
      id_room_site int           NOT NULL CONSTRAINT FK_room_room_site REFERENCES dbo.room_site (id_room_site),
      room_key     nvarchar(64)  NOT NULL,
      mailbox      nvarchar(320) NOT NULL CONSTRAINT UQ_room_mailbox UNIQUE,
      name         nvarchar(120) NOT NULL,
      window_days  int           NOT NULL CONSTRAINT DF_room_window_days DEFAULT 15
                                 CONSTRAINT CK_room_window_days CHECK (window_days BETWEEN 1 AND 1080),
      is_active    bit           NOT NULL CONSTRAINT DF_room_is_active DEFAULT 1,
      created_at   datetime2(0)  NOT NULL CONSTRAINT DF_room_created_at DEFAULT SYSUTCDATETIME(),
      created_by   nvarchar(320) NOT NULL,
      deleted_at   datetime2(0)  NULL,
      deleted_by   nvarchar(320) NULL
    );
    -- room_key (mailbox local part) must be unique among ACTIVE rooms: enforced in code
    -- (lib/rooms/catalog.ts), not with a filtered index, to avoid SET-option issues on app inserts.
    CREATE INDEX IX_room_room_key ON dbo.room (room_key);
  END;

  /* 2. Subprocesses -------------------------------------------------------- */
  DECLARE @id_process int = (SELECT TOP 1 id_process FROM dbo.process WHERE process = @process_name ORDER BY id_process);
  IF @id_process IS NULL
  BEGIN
    INSERT INTO dbo.process (process) VALUES (@process_name);
    SET @id_process = SCOPE_IDENTITY();
  END;

  IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/salas')
    INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Salas', @id_process, N'/process/salas');
  IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/salas/reservar')
    INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Salas - Reservar', @id_process, N'/process/salas/reservar');
  IF NOT EXISTS (SELECT 1 FROM dbo.subprocess WHERE subprocess_url = N'/process/salas/admin')
    INSERT INTO dbo.subprocess (subprocess, id_process, subprocess_url) VALUES (N'Salas - Administrador', @id_process, N'/process/salas/admin');

  /* 3. Menu entry for the two administrators ------------------------------- */
  DECLARE @admins TABLE (email nvarchar(320) PRIMARY KEY);
  INSERT INTO @admins (email) VALUES (N'nicolas.rivera@gsslatam.com'), (N'cristian.baldion@gsslatam.com');

  INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
  SELECT s.id_subprocess, cu.id_company_user
  FROM dbo.[user] u
  JOIN @admins a ON LOWER(LTRIM(RTRIM(u.email))) = a.email
  JOIN dbo.company_user cu ON cu.id_user = u.id
  JOIN dbo.subprocess s ON s.subprocess_url = N'/process/salas'
  WHERE NOT EXISTS (SELECT 1 FROM dbo.subprocess_user_company x
                    WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user);

  /* Validation ------------------------------------------------------------- */
  DECLARE @tables int =
    (SELECT COUNT(*) FROM sys.tables WHERE object_id IN (OBJECT_ID(N'dbo.room_site'), OBJECT_ID(N'dbo.room')));
  DECLARE @subprocesses int =
    (SELECT COUNT(*) FROM dbo.subprocess
     WHERE subprocess_url IN (N'/process/salas', N'/process/salas/reservar', N'/process/salas/admin'));
  DECLARE @admins_found int =
    (SELECT COUNT(DISTINCT a.email) FROM @admins a JOIN dbo.[user] u ON LOWER(LTRIM(RTRIM(u.email))) = a.email);
  DECLARE @admins_granted int =
    (SELECT COUNT(DISTINCT a.email)
     FROM @admins a
     JOIN dbo.[user] u ON LOWER(LTRIM(RTRIM(u.email))) = a.email
     JOIN dbo.company_user cu ON cu.id_user = u.id
     JOIN dbo.subprocess_user_company suc ON suc.id_company_user = cu.id_company_user
     JOIN dbo.subprocess s ON s.id_subprocess = suc.id_subprocess AND s.subprocess_url = N'/process/salas');

  IF @tables <> 2 OR @subprocesses <> 3 OR @admins_granted <> @admins_found
  BEGIN
    ROLLBACK;
    THROW 50001, N'Validation failed: tables, subprocesses or grants do not match. Everything was rolled back.', 1;
  END;

  COMMIT;

  SELECT N'OK' AS result, @tables AS tables_present, @subprocesses AS subprocesses,
         @admins_found AS admins_in_synerlink, @admins_granted AS admins_with_menu;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  THROW;
END CATCH;

/* ---------------------------------------------------------------------------
   ROLLBACK — drops the catalog tables (the module falls back to SALAS_ROOMS).
   Subprocesses and grants are removed with the rollback of 01-rooms-permissions.sql.

SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50000, N'Wrong database', 1;
BEGIN TRAN;
IF OBJECT_ID(N'dbo.room', N'U') IS NOT NULL DROP TABLE dbo.room;
IF OBJECT_ID(N'dbo.room_site', N'U') IS NOT NULL DROP TABLE dbo.room_site;
IF OBJECT_ID(N'dbo.room', N'U') IS NULL AND OBJECT_ID(N'dbo.room_site', N'U') IS NULL COMMIT;
ELSE BEGIN ROLLBACK; THROW 50002, N'Rollback failed', 1; END;
--------------------------------------------------------------------------- */
