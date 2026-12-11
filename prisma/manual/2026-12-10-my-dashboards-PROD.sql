/*
  MANUAL STEP (PROD) — NOT EXECUTED in the pilot; run only with explicit authorization of Nicolás Rivera — "Mis tableros" pilot: personal generated dashboards. 2026-12-10.
  DATABASE: KRONOSDB (the script stops on any other database). BEFORE: COPY_ONLY backup; outside business hours (7–19).
  Authorized by Nicolás Rivera, SynerLink conversation 6, messages 1698–1712 (2026-12-10).

  WHAT IT IS:
    A page stores ONLY a definition (OpenUI Lang) that references approved data sources by key.
    Data is never stored: the server reads it live with the VIEWER's identity and permissions.

  WHAT IT DOES (idempotent; it only creates what is missing). Seven new tables, no change to existing ones:
    data_source                 catalog of approved data sources (owner area, company scope, allowed columns,
                                row filter rule, max rows, excluded sensitive columns)
    data_source_access          who may use a source (company / department / subprocess / role / user; NULL = any)
    generated_page              one personal dashboard (owner, title, status, current version)
    generated_page_version      every saved definition (OpenUI Lang, max 50.000 characters, SHA-256)
    generated_page_data_source  sources referenced by each version
    generated_page_access       sharing: pending -> active / rejected / revoked, linked to the SynerLink request
    data_source_query_log       audit: page views, source queries, denials and saves (who, when, source, rows)

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic validation
  (ROLLBACK + THROW on mismatch; COMMIT otherwise). Seed data is in 2026-12-10-my-dashboards-seed-TEST.sql (TEST only; the PROD catalog is pending).
  ROLLBACK: prisma/manual/2026-12-10-my-dashboards-rollback.sql (only AFTER the code is rolled back).
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53101, N'Unexpected database: this script is only for KRONOSDB.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.data_source', N'U') IS NULL
  CREATE TABLE dbo.data_source (
    id_data_source   INT IDENTITY(1,1) NOT NULL CONSTRAINT data_source_pk PRIMARY KEY,
    source_key       NVARCHAR(64)   NOT NULL CONSTRAINT data_source_key_uq UNIQUE,
    label            NVARCHAR(120)  NOT NULL,
    description      NVARCHAR(500)  NULL,
    owner_area       NVARCHAR(120)  NOT NULL,
    company_scope    NVARCHAR(20)   NOT NULL CONSTRAINT data_source_company_scope_ck CHECK (company_scope IN (N'viewer', N'fixed')),
    id_company       INT            NULL,
    allowed_columns  NVARCHAR(1000) NOT NULL,
    excluded_columns NVARCHAR(1000) NULL,
    row_filter       NVARCHAR(40)   NOT NULL,
    max_rows         INT            NOT NULL CONSTRAINT data_source_max_rows_ck CHECK (max_rows BETWEEN 1 AND 500),
    active           BIT            NOT NULL CONSTRAINT data_source_active_df DEFAULT (1),
    created_at       DATETIME2      NOT NULL CONSTRAINT data_source_created_df DEFAULT (SYSUTCDATETIME()),
    updated_at       DATETIME2      NOT NULL CONSTRAINT data_source_updated_df DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT data_source_fixed_company_ck CHECK (company_scope <> N'fixed' OR id_company IS NOT NULL)
  );

IF OBJECT_ID(N'dbo.data_source_access', N'U') IS NULL
  CREATE TABLE dbo.data_source_access (
    id_data_source_access INT IDENTITY(1,1) NOT NULL CONSTRAINT data_source_access_pk PRIMARY KEY,
    id_data_source        INT           NOT NULL CONSTRAINT data_source_access_source_fk REFERENCES dbo.data_source (id_data_source) ON DELETE CASCADE,
    id_company            INT           NULL,
    id_department         INT           NULL,
    id_subprocess         INT           NULL,
    user_role             NVARCHAR(40)  NULL,
    id_user               NVARCHAR(255) NULL,
    note                  NVARCHAR(300) NULL,
    created_by            NVARCHAR(255) NULL,
    created_at            DATETIME2     NOT NULL CONSTRAINT data_source_access_created_df DEFAULT (SYSUTCDATETIME())
  );

IF OBJECT_ID(N'dbo.generated_page', N'U') IS NULL
  CREATE TABLE dbo.generated_page (
    id_page            INT IDENTITY(1,1) NOT NULL CONSTRAINT generated_page_pk PRIMARY KEY,
    title              NVARCHAR(200) NOT NULL,
    owner_user_id      NVARCHAR(255) NOT NULL,
    author_agent_code  NVARCHAR(60)  NULL,
    status             NVARCHAR(20)  NOT NULL CONSTRAINT generated_page_status_df DEFAULT (N'active')
                       CONSTRAINT generated_page_status_ck CHECK (status IN (N'active', N'archived')),
    current_version_id INT           NULL,
    created_at         DATETIME2     NOT NULL CONSTRAINT generated_page_created_df DEFAULT (SYSUTCDATETIME()),
    updated_at         DATETIME2     NOT NULL CONSTRAINT generated_page_updated_df DEFAULT (SYSUTCDATETIME())
  );

IF OBJECT_ID(N'dbo.generated_page_version', N'U') IS NULL
  CREATE TABLE dbo.generated_page_version (
    id_version       INT IDENTITY(1,1) NOT NULL CONSTRAINT generated_page_version_pk PRIMARY KEY,
    id_page          INT           NOT NULL CONSTRAINT generated_page_version_page_fk REFERENCES dbo.generated_page (id_page) ON DELETE CASCADE,
    version          INT           NOT NULL,
    spec             NVARCHAR(MAX) NOT NULL CONSTRAINT generated_page_version_spec_ck CHECK (LEN(spec) BETWEEN 1 AND 50000),
    spec_hash        CHAR(64)      NOT NULL,
    library_version  NVARCHAR(20)  NOT NULL,
    created_by       NVARCHAR(255) NOT NULL,
    created_by_agent NVARCHAR(60)  NULL,
    created_at       DATETIME2     NOT NULL CONSTRAINT generated_page_version_created_df DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT generated_page_version_uq UNIQUE (id_page, version)
  );

IF OBJECT_ID(N'dbo.generated_page_data_source', N'U') IS NULL
  CREATE TABLE dbo.generated_page_data_source (
    id_page_data_source INT IDENTITY(1,1) NOT NULL CONSTRAINT generated_page_data_source_pk PRIMARY KEY,
    id_version          INT          NOT NULL CONSTRAINT generated_page_data_source_version_fk REFERENCES dbo.generated_page_version (id_version) ON DELETE CASCADE,
    source_key          NVARCHAR(64) NOT NULL,
    CONSTRAINT generated_page_data_source_uq UNIQUE (id_version, source_key)
  );

IF OBJECT_ID(N'dbo.generated_page_access', N'U') IS NULL
  CREATE TABLE dbo.generated_page_access (
    id_page_access     INT IDENTITY(1,1) NOT NULL CONSTRAINT generated_page_access_pk PRIMARY KEY,
    id_page            INT           NOT NULL CONSTRAINT generated_page_access_page_fk REFERENCES dbo.generated_page (id_page) ON DELETE CASCADE,
    grantee_user_id    NVARCHAR(255) NOT NULL,
    status             NVARCHAR(20)  NOT NULL CONSTRAINT generated_page_access_status_df DEFAULT (N'pending')
                       CONSTRAINT generated_page_access_status_ck CHECK (status IN (N'pending', N'active', N'rejected', N'revoked')),
    id_request_general INT           NULL,
    requested_by       NVARCHAR(255) NOT NULL,
    decided_by         NVARCHAR(255) NULL,
    created_at         DATETIME2     NOT NULL CONSTRAINT generated_page_access_created_df DEFAULT (SYSUTCDATETIME()),
    decided_at         DATETIME2     NULL
  );

IF OBJECT_ID(N'dbo.data_source_query_log', N'U') IS NULL
  CREATE TABLE dbo.data_source_query_log (
    id_log         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT data_source_query_log_pk PRIMARY KEY,
    event          NVARCHAR(20)  NOT NULL CONSTRAINT data_source_query_log_event_ck
                   CHECK (event IN (N'page_view', N'query', N'denied', N'error', N'save', N'share', N'rate_limited', N'export')),
    id_page        INT           NULL,
    source_key     NVARCHAR(64)  NULL,
    viewer_user_id NVARCHAR(255) NOT NULL,
    agent_code     NVARCHAR(60)  NULL,
    id_company     INT           NULL,
    row_count      INT           NULL,
    duration_ms    INT           NULL,
    detail         NVARCHAR(400) NULL,
    created_at     DATETIME2     NOT NULL CONSTRAINT data_source_query_log_created_df DEFAULT (SYSUTCDATETIME())
  );

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'generated_page_owner_idx' AND object_id = OBJECT_ID(N'dbo.generated_page'))
  CREATE INDEX generated_page_owner_idx ON dbo.generated_page (owner_user_id, status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'generated_page_access_grantee_idx' AND object_id = OBJECT_ID(N'dbo.generated_page_access'))
  CREATE INDEX generated_page_access_grantee_idx ON dbo.generated_page_access (grantee_user_id, status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'data_source_access_source_idx' AND object_id = OBJECT_ID(N'dbo.data_source_access'))
  CREATE INDEX data_source_access_source_idx ON dbo.data_source_access (id_data_source);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'data_source_query_log_viewer_idx' AND object_id = OBJECT_ID(N'dbo.data_source_query_log'))
  CREATE INDEX data_source_query_log_viewer_idx ON dbo.data_source_query_log (viewer_user_id, event, created_at);

-- Automatic validation: the seven tables must exist, or nothing is kept.
DECLARE @tables INT = (SELECT COUNT(*) FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo') AND name IN (
  N'data_source', N'data_source_access', N'generated_page', N'generated_page_version',
  N'generated_page_data_source', N'generated_page_access', N'data_source_query_log'));
IF @tables <> 7
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53102, N'Validation failed: the seven "Mis tableros" tables were not created.', 1;
END

COMMIT TRANSACTION;

SELECT DB_NAME() AS [database], @tables AS my_dashboards_tables, @@TRANCOUNT AS open_transactions;
