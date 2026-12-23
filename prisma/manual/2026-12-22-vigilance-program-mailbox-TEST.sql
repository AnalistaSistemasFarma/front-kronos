-- TEST (KRONOSDB_PRUEBAS).
-- Vigilance program shared mailboxes: one Microsoft 365 SHARED MAILBOX per company and program
-- (pharmacovigilance / technovigilance). When a row exists, the case e-mails (automatic acknowledgement
-- and the ones written from the case) leave from that mailbox and the reporter's replies are read from it.
-- Without a row, the previous behaviour stays (personal mailbox of the company contact / of the writer).
-- Before running: the mailbox must be a SHARED MAILBOX (not a distribution list) of a tenant enabled in the
-- Correo module (CORREO_INQUILINOS), and the Correo Graph app must be allowed to send and read it.
-- Fill the addresses below; an empty address leaves that program without shared mailbox (row removed).
-- Idempotent. Requires 2026-12-16-pharmacovigilance-company-contacts.

SET XACT_ABORT ON;
IF DB_NAME() <> N'KRONOSDB_PRUEBAS'
  THROW 53189, N'This script is for KRONOSDB_PRUEBAS only.', 1;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.pharmacovigilance_program_mailbox', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.pharmacovigilance_program_mailbox (
    id_company INT NOT NULL,
    module_key NVARCHAR(40) NOT NULL,
    mailbox NVARCHAR(320) NOT NULL,
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_pharmacovigilance_program_mailbox_updated DEFAULT (SYSUTCDATETIME()),
    updated_by NVARCHAR(1000) NULL,
    CONSTRAINT PK_pharmacovigilance_program_mailbox PRIMARY KEY (id_company, module_key),
    CONSTRAINT FK_pharmacovigilance_program_mailbox_company FOREIGN KEY (id_company) REFERENCES dbo.company (id_company),
    CONSTRAINT CK_pharmacovigilance_program_mailbox_module CHECK (module_key IN (N'pharmacovigilance', N'technovigilance'))
  );
END

DECLARE @actor NVARCHAR(1000) = N'pharmacovigilance-program-mailbox';

-- ONELATAMPHARMA shared mailboxes (given by OLP on 2026-12-23).
DECLARE @olp_pharmacovigilance_mailbox NVARCHAR(320) = N'farmacovigilancia@onelatampharma.com';
DECLARE @olp_technovigilance_mailbox NVARCHAR(320) = N'tecnovigilancia@onelatampharma.com';

IF (SELECT COUNT(*) FROM dbo.company WHERE company = N'ONELATAMPHARMA') <> 1
  THROW 53190, N'ONELATAMPHARMA company not found or not unique.', 1;
DECLARE @olp INT = (SELECT id_company FROM dbo.company WHERE company = N'ONELATAMPHARMA');

DECLARE @boxes TABLE (id_company INT, module_key NVARCHAR(40), mailbox NVARCHAR(320));
INSERT INTO @boxes VALUES
  (@olp, N'pharmacovigilance', LOWER(LTRIM(RTRIM(@olp_pharmacovigilance_mailbox)))),
  (@olp, N'technovigilance', LOWER(LTRIM(RTRIM(@olp_technovigilance_mailbox))));

IF EXISTS (SELECT 1 FROM @boxes WHERE mailbox <> N'' AND (mailbox NOT LIKE N'_%@_%._%' OR mailbox LIKE N'%[ ;,]%'))
  THROW 53191, N'A shared mailbox address is not a valid e-mail address.', 1;

DELETE pm
FROM dbo.pharmacovigilance_program_mailbox pm
INNER JOIN @boxes b ON b.id_company = pm.id_company AND b.module_key = pm.module_key
WHERE b.mailbox = N'';

UPDATE pm SET mailbox = b.mailbox, updated_at = SYSUTCDATETIME(), updated_by = @actor
FROM dbo.pharmacovigilance_program_mailbox pm
INNER JOIN @boxes b ON b.id_company = pm.id_company AND b.module_key = pm.module_key
WHERE b.mailbox <> N'' AND pm.mailbox <> b.mailbox;

INSERT INTO dbo.pharmacovigilance_program_mailbox (id_company, module_key, mailbox, updated_by)
SELECT b.id_company, b.module_key, b.mailbox, @actor
FROM @boxes b
WHERE b.mailbox <> N''
  AND NOT EXISTS (SELECT 1 FROM dbo.pharmacovigilance_program_mailbox pm WHERE pm.id_company = b.id_company AND pm.module_key = b.module_key);

SELECT pm.id_company, c.company, pm.module_key, pm.mailbox, pm.updated_at
FROM dbo.pharmacovigilance_program_mailbox pm
INNER JOIN dbo.company c ON c.id_company = pm.id_company
ORDER BY c.company, pm.module_key;

COMMIT TRANSACTION;
