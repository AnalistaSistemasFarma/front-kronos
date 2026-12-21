-- PROD (KRONOSDB). Same script as TEST.
-- Pharmacovigilance case management (dashboard, interactions history, e-mail templates, dossier):
--   pharmacovigilance_case            one row per pharmacovigilance request: case status and classification.
--   pharmacovigilance_case_event      interactions history (status changes, notes, e-mails sent and received).
--   pharmacovigilance_email_template  e-mail templates (company NULL = shared by every company).
-- Requires 2026-12-15-pharmacovigilance-module-PROD.sql. Idempotent.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.pharmacovigilance_case', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.pharmacovigilance_case (
    id_request_general INT NOT NULL CONSTRAINT PK_pharmacovigilance_case PRIMARY KEY,
    status_key NVARCHAR(40) NOT NULL CONSTRAINT DF_pharmacovigilance_case_status DEFAULT (N'received'),
    classification NVARCHAR(20) NOT NULL CONSTRAINT DF_pharmacovigilance_case_classification DEFAULT (N'unclassified'),
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_pharmacovigilance_case_updated DEFAULT (SYSUTCDATETIME()),
    updated_by NVARCHAR(64) NULL,
    CONSTRAINT FK_pharmacovigilance_case_request FOREIGN KEY (id_request_general) REFERENCES dbo.requests_general (id),
    CONSTRAINT CK_pharmacovigilance_case_classification CHECK (classification IN (N'unclassified', N'serious', N'non_serious'))
  );
END

IF OBJECT_ID(N'dbo.pharmacovigilance_case_event', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.pharmacovigilance_case_event (
    id INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_pharmacovigilance_case_event PRIMARY KEY,
    id_request_general INT NOT NULL,
    event_type NVARCHAR(20) NOT NULL,
    status_key NVARCHAR(40) NULL,
    visibility NVARCHAR(10) NOT NULL,
    channel NVARCHAR(10) NOT NULL,
    message NVARCHAR(MAX) NULL,
    email_to NVARCHAR(1000) NULL,
    email_subject NVARCHAR(300) NULL,
    id_template INT NULL,
    created_by NVARCHAR(64) NULL,
    created_by_name NVARCHAR(200) NULL,
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_pharmacovigilance_case_event_created DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_pharmacovigilance_case_event_request FOREIGN KEY (id_request_general) REFERENCES dbo.requests_general (id),
    CONSTRAINT CK_pharmacovigilance_case_event_type CHECK (event_type IN (N'received', N'status', N'note', N'email_out', N'email_in', N'classification', N'dossier')),
    CONSTRAINT CK_pharmacovigilance_case_event_visibility CHECK (visibility IN (N'reporter', N'internal')),
    CONSTRAINT CK_pharmacovigilance_case_event_channel CHECK (channel IN (N'system', N'web', N'email', N'internal'))
  );
  CREATE INDEX IX_pharmacovigilance_case_event_request ON dbo.pharmacovigilance_case_event (id_request_general, created_at);
END

IF OBJECT_ID(N'dbo.pharmacovigilance_email_template', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.pharmacovigilance_email_template (
    id INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_pharmacovigilance_email_template PRIMARY KEY,
    id_company INT NULL,
    name NVARCHAR(120) NOT NULL,
    subject NVARCHAR(300) NOT NULL,
    body NVARCHAR(MAX) NOT NULL,
    status_key NVARCHAR(40) NULL,
    active BIT NOT NULL CONSTRAINT DF_pharmacovigilance_email_template_active DEFAULT (1),
    display_order INT NOT NULL CONSTRAINT DF_pharmacovigilance_email_template_order DEFAULT (0),
    updated_by NVARCHAR(64) NULL,
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_pharmacovigilance_email_template_updated DEFAULT (SYSUTCDATETIME())
  );
END

-- Shared starter templates (the team edits them in the module). {{...}} are replaced when sending.
IF NOT EXISTS (SELECT 1 FROM dbo.pharmacovigilance_email_template)
BEGIN
  INSERT INTO dbo.pharmacovigilance_email_template (id_company, name, subject, body, status_key, display_order) VALUES
  (NULL, N'Acuse de recibo', N'Hemos recibido su reporte {{radicado}}',
   N'Estimado(a) {{reportante}}:

Hemos recibido su reporte de farmacovigilancia con el radicado **{{radicado}}** el {{fecha_recepcion}}.

Nuestro equipo lo revisará y le informará por este medio cualquier novedad.

Cordialmente,
{{responsable}}
Farmacovigilancia · {{empresa}}', N'in_review', 0),
  (NULL, N'Solicitud de información adicional', N'Información adicional para su reporte {{radicado}}',
   N'Estimado(a) {{reportante}}:

Para continuar con el análisis del reporte **{{radicado}}** necesitamos la siguiente información:

-

Puede responder a este correo con los datos o los soportes.

Cordialmente,
{{responsable}}
Farmacovigilancia · {{empresa}}', N'info_requested', 1),
  (NULL, N'Caso en investigación', N'Su reporte {{radicado}} está en investigación',
   N'Estimado(a) {{reportante}}:

Le informamos que el reporte **{{radicado}}** se encuentra en investigación. Le avisaremos cuando tengamos una conclusión.

Cordialmente,
{{responsable}}
Farmacovigilancia · {{empresa}}', N'investigating', 2),
  (NULL, N'Cierre del caso', N'Cierre de su reporte {{radicado}}',
   N'Estimado(a) {{reportante}}:

Le informamos que el análisis del reporte **{{radicado}}** finalizó con la siguiente conclusión:



Agradecemos su reporte, que contribuye a la seguridad de los pacientes.

Cordialmente,
{{responsable}}
Farmacovigilancia · {{empresa}}', NULL, 3);
END

COMMIT TRANSACTION;

SELECT name, subject, status_key FROM dbo.pharmacovigilance_email_template ORDER BY display_order;
