-- TEST (KRONOSDB_PRUEBAS).
-- Pharmacovigilance company contacts: who owns client communication per company.
--   Ryan        -> Allison Gabriela Parra (gabriela.parra@ryanlab.com)
--   Farmalogica -> Diana Patricia Lozano (diana.lozano@gsslatam.com)
--   OLP         -> Daniel Quiroga (daniel.quiroga@gsslatam.com)
-- Rewires process owner, task template assignees, open case tasks and module grants.
-- Idempotent. Requires 2026-12-15-pharmacovigilance-module.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.pharmacovigilance_company_contact', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.pharmacovigilance_company_contact (
    id_company INT NOT NULL CONSTRAINT PK_pharmacovigilance_company_contact PRIMARY KEY,
    id_user NVARCHAR(1000) NOT NULL,
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_pharmacovigilance_company_contact_updated DEFAULT (SYSUTCDATETIME()),
    updated_by NVARCHAR(1000) NULL,
    CONSTRAINT FK_pharmacovigilance_company_contact_company FOREIGN KEY (id_company) REFERENCES dbo.company (id_company),
    CONSTRAINT FK_pharmacovigilance_company_contact_user FOREIGN KEY (id_user) REFERENCES dbo.[user] (id)
  );
END

DECLARE @actor NVARCHAR(1000) = N'pharmacovigilance-company-contacts';

DECLARE @gabriela NVARCHAR(1000) = (
  SELECT TOP 1 id FROM dbo.[user]
  WHERE LOWER(email) = N'gabriela.parra@ryanlab.com' AND isActive = 1
);
IF @gabriela IS NULL THROW 53170, N'Gabriela Parra user not found (gabriela.parra@ryanlab.com).', 1;

DECLARE @diana NVARCHAR(1000) = (
  SELECT TOP 1 id FROM dbo.[user]
  WHERE LOWER(email) = N'diana.lozano@gsslatam.com' AND isActive = 1
);
IF @diana IS NULL THROW 53171, N'Diana Lozano user not found (diana.lozano@gsslatam.com).', 1;

DECLARE @daniel NVARCHAR(1000) = (
  SELECT TOP 1 id FROM dbo.[user]
  WHERE LOWER(email) = N'daniel.quiroga@gsslatam.com' AND isActive = 1
);
IF @daniel IS NULL THROW 53172, N'Daniel Quiroga user not found (daniel.quiroga@gsslatam.com).', 1;

DECLARE @ryan INT = (
  SELECT TOP 1 id_company FROM dbo.company WHERE company LIKE N'LABORATORIOS RYAN%' ORDER BY id_company
);
IF @ryan IS NULL THROW 53173, N'LABORATORIOS RYAN company not found.', 1;

DECLARE @farma INT = (
  SELECT TOP 1 id_company FROM dbo.company WHERE company LIKE N'FARMALOGICA%' ORDER BY id_company
);
IF @farma IS NULL THROW 53174, N'FARMALOGICA company not found.', 1;

DECLARE @olp INT = (
  SELECT TOP 1 id_company FROM dbo.company WHERE company = N'ONELATAMPHARMA' ORDER BY id_company
);
IF @olp IS NULL THROW 53175, N'ONELATAMPHARMA company not found.', 1;

IF NOT EXISTS (SELECT 1 FROM dbo.company_user WHERE id_user = @gabriela AND id_company = @ryan)
  INSERT INTO dbo.company_user (id_company, id_user) VALUES (@ryan, @gabriela);

IF NOT EXISTS (SELECT 1 FROM dbo.company_user WHERE id_user = @diana AND id_company = @farma)
  INSERT INTO dbo.company_user (id_company, id_user) VALUES (@farma, @diana);

IF NOT EXISTS (SELECT 1 FROM dbo.company_user WHERE id_user = @daniel AND id_company = @olp)
  INSERT INTO dbo.company_user (id_company, id_user) VALUES (@olp, @daniel);

DECLARE @map TABLE (id_company INT NOT NULL PRIMARY KEY, id_user NVARCHAR(1000) NOT NULL);
INSERT INTO @map (id_company, id_user) VALUES
  (@ryan, @gabriela),
  (@farma, @diana),
  (@olp, @daniel);

MERGE dbo.pharmacovigilance_company_contact AS t
USING @map AS s
ON t.id_company = s.id_company
WHEN MATCHED THEN
  UPDATE SET id_user = s.id_user, updated_at = SYSUTCDATETIME(), updated_by = @actor
WHEN NOT MATCHED THEN
  INSERT (id_company, id_user, updated_by) VALUES (s.id_company, s.id_user, @actor);

DECLARE @procs TABLE (id_process INT NOT NULL PRIMARY KEY, id_company INT NOT NULL, id_user NVARCHAR(1000) NOT NULL);
INSERT INTO @procs (id_process, id_company, id_user)
SELECT DISTINCT pc.id, m.id_company, m.id_user
  FROM @map m
 INNER JOIN dbo.company_category_request ccr ON ccr.id_company = m.id_company
 INNER JOIN dbo.category_request cr ON cr.id = ccr.id_category_request
 INNER JOIN dbo.process_category pc ON pc.id_category_request = cr.id
 WHERE cr.module_key = N'pharmacovigilance'
    OR (cr.category = N'Farmacovigilancia' AND pc.process = N'Reporte de Evento Adverso (web)');

UPDATE pc
   SET assigned = p.id_user
  FROM dbo.process_category pc
 INNER JOIN @procs p ON p.id_process = pc.id;

INSERT INTO dbo.user_process_category_request_general (id_process_category, id_user)
SELECT p.id_process, p.id_user
  FROM @procs p
 WHERE NOT EXISTS (
   SELECT 1 FROM dbo.user_process_category_request_general x
    WHERE x.id_process_category = p.id_process AND x.id_user = p.id_user
 );

-- Keep the company contact as the only process inbox owner (drop the pilot assignee).
DELETE up
  FROM dbo.user_process_category_request_general up
 INNER JOIN @procs p ON p.id_process = up.id_process_category
 WHERE up.id_user <> p.id_user;

INSERT INTO dbo.user_task_request_general (id_task, id_user)
SELECT tpc.id, p.id_user
  FROM @procs p
 INNER JOIN dbo.task_process_category tpc ON tpc.id_process_category = p.id_process AND tpc.active = 1
 WHERE NOT EXISTS (
   SELECT 1 FROM dbo.user_task_request_general x
    WHERE x.id_task = tpc.id AND x.id_user = p.id_user
 );

UPDATE trg
   SET id_assigned = p.id_user
  FROM dbo.task_request_general trg
 INNER JOIN dbo.task_process_category tpc ON tpc.id = trg.id_task
 INNER JOIN @procs p ON p.id_process = tpc.id_process_category
 WHERE trg.id_status NOT IN (2, 3)
   AND (trg.id_assigned IS NULL OR trg.id_assigned <> p.id_user);

INSERT INTO dbo.subprocess_user_company (id_subprocess, id_company_user)
SELECT s.id_subprocess, cu.id_company_user
  FROM @map m
 INNER JOIN dbo.company_user cu ON cu.id_user = m.id_user AND cu.id_company = m.id_company
 CROSS JOIN dbo.subprocess s
 WHERE s.subprocess_url IN (
   N'/process/request-general/pharmacovigilance',
   N'process/request-general/pharmacovigilance',
   N'/process/request-general/pharmacovigilance/manage',
   N'process/request-general/pharmacovigilance/manage'
 )
   AND NOT EXISTS (
     SELECT 1 FROM dbo.subprocess_user_company x
      WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user
   );

COMMIT TRANSACTION;

SELECT c.company, u.name, u.email, pcc.updated_at
  FROM dbo.pharmacovigilance_company_contact pcc
 INNER JOIN dbo.company c ON c.id_company = pcc.id_company
 INNER JOIN dbo.[user] u ON u.id = pcc.id_user
 ORDER BY c.company;

SELECT pc.id, c.company, pc.process, ua.name AS assigned_name
  FROM dbo.process_category pc
 INNER JOIN dbo.category_request cr ON cr.id = pc.id_category_request
 INNER JOIN dbo.company_category_request ccr ON ccr.id_category_request = cr.id
 INNER JOIN dbo.company c ON c.id_company = ccr.id_company
 LEFT JOIN dbo.[user] ua ON ua.id = pc.assigned
 WHERE cr.module_key = N'pharmacovigilance'
 ORDER BY c.company, pc.id;
