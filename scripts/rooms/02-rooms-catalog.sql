/*
  Rooms module (/process/salas) — room catalog by company. 2026-12-11.
  Request of Cristian Baldión (SynerLink project «MÓDULO DE SALAS»):
  the sites (sedes) are ALL the companies of SynerLink (dbo.company).

  1. Creates (if missing) dbo.room: each room belongs to a company
     (dbo.company.id_company); soft delete with is_active = 0.
     The first time the module reads an EMPTY dbo.room it imports the rooms of
     SALAS_ROOMS into the GSS company, so nothing has to be loaded by hand.
     If a previous draft of this script was run (dbo.room with id_room_site and
     dbo.room_site), and dbo.room is still empty, both are replaced.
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

  /* 0. Replace an empty table from the previous draft (sites table) -------- */
  IF OBJECT_ID(N'dbo.room', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.room', N'id_company') IS NULL
  BEGIN
    DECLARE @old_rows int;
    EXEC sp_executesql N'SELECT @n = COUNT(*) FROM dbo.room', N'@n int OUTPUT', @n = @old_rows OUTPUT;
    IF @old_rows > 0
      THROW 50003, N'dbo.room already has rows in the old format (by site). Not changed: ask Senhatsumi for a migration.', 1;
    DROP TABLE dbo.room;
  END;
  IF OBJECT_ID(N'dbo.room_site', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.room', N'U') IS NULL
    DROP TABLE dbo.room_site;

  /* 1. Catalog table -------------------------------------------------------- */
  -- Dynamic SQL so the batch compiles even if an old dbo.room existed when it started.
  IF OBJECT_ID(N'dbo.room', N'U') IS NULL
  EXEC sp_executesql N'
    CREATE TABLE dbo.room (
      id_room      int IDENTITY(1,1) NOT NULL CONSTRAINT PK_room PRIMARY KEY,
      id_company   int           NOT NULL CONSTRAINT FK_room_company REFERENCES dbo.company (id_company),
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
    CREATE INDEX IX_room_room_key ON dbo.room (room_key);
    CREATE INDEX IX_room_company ON dbo.room (id_company);';
  -- room_key (mailbox local part) must be unique among ACTIVE rooms: enforced in code
  -- (lib/rooms/catalog.ts), not with a filtered index, to avoid SET-option issues on app inserts.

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
  DECLARE @room_ok int =
    CASE WHEN OBJECT_ID(N'dbo.room', N'U') IS NOT NULL AND COL_LENGTH(N'dbo.room', N'id_company') IS NOT NULL THEN 1 ELSE 0 END;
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

  IF @room_ok <> 1 OR @subprocesses <> 3 OR @admins_granted <> @admins_found
  BEGIN
    ROLLBACK;
    THROW 50001, N'Validation failed: table, subprocesses or grants do not match. Everything was rolled back.', 1;
  END;

  COMMIT;

  SELECT N'OK' AS result, @room_ok AS room_table_ready, @subprocesses AS subprocesses,
         @admins_found AS admins_in_synerlink, @admins_granted AS admins_with_menu,
         (SELECT COUNT(*) FROM dbo.company) AS companies_as_sites;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  THROW;
END CATCH;

/* ---------------------------------------------------------------------------
   ROLLBACK — drops the catalog table (the module falls back to SALAS_ROOMS).
   Subprocesses and grants are removed with the rollback of 01-rooms-permissions.sql.

SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS' THROW 50000, N'Wrong database', 1;
BEGIN TRAN;
IF OBJECT_ID(N'dbo.room', N'U') IS NOT NULL DROP TABLE dbo.room;
IF OBJECT_ID(N'dbo.room', N'U') IS NULL COMMIT;
ELSE BEGIN ROLLBACK; THROW 50002, N'Rollback failed', 1; END;
--------------------------------------------------------------------------- */
