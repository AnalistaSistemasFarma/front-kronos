/*
  MANUAL STEP (PROD) — NOT EXECUTED; run only with Nicolás Rivera's authorization, outside office hours (7–19), after a COPY_ONLY backup and BEFORE the code. — «Catálogo de datos» for «Mis tableros». 2026-12-10.
  DATABASE: KRONOSDB (production; the script stops on any other database).
  Authorized by Nicolás Rivera, SynerLink testing conversation 6, messages 1769–1772 (2026-12-10).

  WHAT IT IS:
    Users of «Mis tableros» must not depend on code changes for new fields or calculations.
    An administrator registers an approved SQL VIEW from an allowlisted read-only connection
    and describes its fields (dimension or measure, aggregations, sensitivity, format, drill
    level) and row rules. The app builds parameterized SQL against that view only; identifiers
    come from these tables and are re-checked against sys.columns, never from user input.

  WHAT IT DOES (idempotent; it only creates what is missing):
    data_catalog_source       origin of a data_source row (1:1): connection key, schema.view,
                              date column, lookback cap, version, "override code source" flag
    data_catalog_field        fields of the view (label, kind, aggregations, sensitivity,
                              filterable / groupable / list, drill levels "key:level,...", format,
                              derivation = approved code calculation, e.g. request_sla_status)
    data_catalog_row_rule     row rules applied with the VIEWER identity
                              ('all' | 'company' | 'user_column' | 'department' | 'fixed')
    data_catalog_change_log   audit of every catalog change (who, when, before/after)
    data_source_access        + can_view_sensitive BIT (explicit grant for 'sensitive' fields)
    dbo.vw_dashboard_my_requests   wide approved view of SynerLink requests (one row per request)

  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, automatic validation
  (ROLLBACK + THROW on mismatch; COMMIT otherwise).
  SEED: 2026-12-10-data-catalog-seed-PROD.sql. ROLLBACK: 2026-12-10-data-catalog-rollback.sql.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;

IF DB_NAME() <> N'KRONOSDB'
  THROW 53201, N'Unexpected database: this script is only for KRONOSDB (production).', 1;
IF OBJECT_ID(N'dbo.data_source', N'U') IS NULL OR OBJECT_ID(N'dbo.data_source_access', N'U') IS NULL
  THROW 53202, N'Run 2026-12-10-my-dashboards-PROD.sql first (data_source / data_source_access are missing).', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL
  CREATE TABLE dbo.data_catalog_source (
    id_data_source      INT            NOT NULL CONSTRAINT data_catalog_source_pk PRIMARY KEY
                        CONSTRAINT data_catalog_source_source_fk REFERENCES dbo.data_source (id_data_source) ON DELETE CASCADE,
    origin_type         NVARCHAR(20)   NOT NULL CONSTRAINT data_catalog_source_origin_type_ck CHECK (origin_type IN (N'sql_view', N'sap_documents')),
    origin_connection   NVARCHAR(40)   NOT NULL,
    origin_object       NVARCHAR(256)  NOT NULL,
    date_column         NVARCHAR(128)  NULL,
    max_lookback_months INT            NOT NULL CONSTRAINT data_catalog_source_lookback_df DEFAULT (24)
                        CONSTRAINT data_catalog_source_lookback_ck CHECK (max_lookback_months BETWEEN 1 AND 36),
    max_facts           INT            NOT NULL CONSTRAINT data_catalog_source_facts_df DEFAULT (5000)
                        CONSTRAINT data_catalog_source_facts_ck CHECK (max_facts BETWEEN 1 AND 100000),
    summary_label       NVARCHAR(120)  NULL,
    override_code       BIT            NOT NULL CONSTRAINT data_catalog_source_override_df DEFAULT (0),
    version             INT            NOT NULL CONSTRAINT data_catalog_source_version_df DEFAULT (1),
    updated_by          NVARCHAR(255)  NULL,
    updated_at          DATETIME2      NOT NULL CONSTRAINT data_catalog_source_updated_df DEFAULT (SYSUTCDATETIME())
  );

IF OBJECT_ID(N'dbo.data_catalog_field', N'U') IS NULL
  CREATE TABLE dbo.data_catalog_field (
    id_field         INT IDENTITY(1,1) NOT NULL CONSTRAINT data_catalog_field_pk PRIMARY KEY,
    id_data_source   INT            NOT NULL CONSTRAINT data_catalog_field_source_fk REFERENCES dbo.data_catalog_source (id_data_source) ON DELETE CASCADE,
    column_name      NVARCHAR(128)  NULL,
    derivation       NVARCHAR(40)   NULL,
    field_key        NVARCHAR(32)   NOT NULL,
    label            NVARCHAR(80)   NOT NULL,
    kind             NVARCHAR(12)   NOT NULL CONSTRAINT data_catalog_field_kind_ck CHECK (kind IN (N'dimension', N'measure')),
    data_type        NVARCHAR(12)   NOT NULL CONSTRAINT data_catalog_field_type_ck CHECK (data_type IN (N'text', N'number', N'date', N'bool')),
    allowed_aggs     NVARCHAR(60)   NULL,
    default_agg      NVARCHAR(10)   NULL,
    sensitivity      NVARCHAR(12)   NOT NULL CONSTRAINT data_catalog_field_sensitivity_df DEFAULT (N'normal')
                     CONSTRAINT data_catalog_field_sensitivity_ck CHECK (sensitivity IN (N'normal', N'sensitive', N'blocked')),
    is_filterable    BIT            NOT NULL CONSTRAINT data_catalog_field_filterable_df DEFAULT (0),
    is_groupable     BIT            NOT NULL CONSTRAINT data_catalog_field_groupable_df DEFAULT (0),
    is_list          BIT            NOT NULL CONSTRAINT data_catalog_field_list_df DEFAULT (0),
    hierarchies      NVARCHAR(200)  NULL,
    format           NVARCHAR(12)   NOT NULL CONSTRAINT data_catalog_field_format_df DEFAULT (N'text')
                     CONSTRAINT data_catalog_field_format_ck CHECK (format IN (N'money', N'number', N'percent', N'date', N'text', N'count')),
    sort_order       INT            NOT NULL CONSTRAINT data_catalog_field_sort_df DEFAULT (0),
    created_at       DATETIME2      NOT NULL CONSTRAINT data_catalog_field_created_df DEFAULT (SYSUTCDATETIME()),
    updated_at       DATETIME2      NOT NULL CONSTRAINT data_catalog_field_updated_df DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT data_catalog_field_key_uq UNIQUE (id_data_source, field_key),
    CONSTRAINT data_catalog_field_origin_ck CHECK (column_name IS NOT NULL OR derivation IS NOT NULL)
  );

IF OBJECT_ID(N'dbo.data_catalog_row_rule', N'U') IS NULL
  CREATE TABLE dbo.data_catalog_row_rule (
    id_rule        INT IDENTITY(1,1) NOT NULL CONSTRAINT data_catalog_row_rule_pk PRIMARY KEY,
    id_data_source INT            NOT NULL CONSTRAINT data_catalog_row_rule_source_fk REFERENCES dbo.data_catalog_source (id_data_source) ON DELETE CASCADE,
    rule_type      NVARCHAR(20)   NOT NULL CONSTRAINT data_catalog_row_rule_type_ck CHECK (rule_type IN (N'all', N'company', N'user_column', N'department', N'fixed')),
    rule_key       NVARCHAR(32)   NULL,
    column_name    NVARCHAR(128)  NULL,
    mapping        NVARCHAR(500)  NULL,
    note           NVARCHAR(300)  NULL,
    created_by     NVARCHAR(255)  NULL,
    created_at     DATETIME2      NOT NULL CONSTRAINT data_catalog_row_rule_created_df DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT data_catalog_row_rule_column_ck CHECK (rule_type = N'all' OR column_name IS NOT NULL)
  );

IF OBJECT_ID(N'dbo.data_catalog_change_log', N'U') IS NULL
  CREATE TABLE dbo.data_catalog_change_log (
    id_change      BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT data_catalog_change_log_pk PRIMARY KEY,
    id_data_source INT            NULL,
    source_key     NVARCHAR(64)   NOT NULL,
    entity         NVARCHAR(20)   NOT NULL CONSTRAINT data_catalog_change_log_entity_ck CHECK (entity IN (N'source', N'field', N'row_rule', N'access', N'preview')),
    action         NVARCHAR(20)   NOT NULL CONSTRAINT data_catalog_change_log_action_ck CHECK (action IN (N'create', N'update', N'delete', N'run')),
    changed_by     NVARCHAR(255)  NOT NULL,
    detail         NVARCHAR(4000) NULL,
    created_at     DATETIME2      NOT NULL CONSTRAINT data_catalog_change_log_created_df DEFAULT (SYSUTCDATETIME())
  );

IF COL_LENGTH(N'dbo.data_source_access', N'can_view_sensitive') IS NULL
  ALTER TABLE dbo.data_source_access ADD can_view_sensitive BIT NOT NULL CONSTRAINT data_source_access_sensitive_df DEFAULT (0);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'data_catalog_change_log_source_idx' AND object_id = OBJECT_ID(N'dbo.data_catalog_change_log'))
  CREATE INDEX data_catalog_change_log_source_idx ON dbo.data_catalog_change_log (source_key, created_at);

/*
  Wide approved view of SynerLink requests: ONE ROW PER REQUEST. No viewer scoping here: the
  catalog row rules add it (company in the viewer companies; requester_id = viewer OR the viewer
  in responsible_ids). The SLA inputs are the same as lib/requests-general/slaScope.ts
  (SLA_CONFIG_SELECT_SQL) and request_sla_pause as FOR JSON; sla_status and days_to_due are
  computed by the app (derivation "request_sla", same rule as the request lists).
  Compatibility level 130: FOR XML PATH instead of STRING_AGG.
*/
IF OBJECT_ID(N'dbo.vw_dashboard_my_requests', N'V') IS NULL
  EXEC (N'CREATE VIEW dbo.vw_dashboard_my_requests AS SELECT 1 AS placeholder');
EXEC (N'ALTER VIEW dbo.vw_dashboard_my_requests AS
SELECT
  rg.id AS request_id,
  LTRIM(RTRIM(rg.subject_request)) AS subject,
  N''#'' + CAST(rg.id AS NVARCHAR(12)) + N'' '' + LEFT(ISNULL(LTRIM(RTRIM(rg.subject_request)), N''''), 60) AS request_label,
  rg.consecutive,
  rg.id_company,
  LTRIM(RTRIM(c.company)) AS company,
  rg.status_req,
  ISNULL(LTRIM(RTRIM(sc.status)), N''Sin estado'') AS status,
  CAST(CASE WHEN rg.status_req IN (2, 3, 6) THEN 0 ELSE 1 END AS INT) AS is_open,
  pc.id AS id_process_category,
  ISNULL(LTRIM(RTRIM(pc.process)), N''Sin proceso'') AS process,
  rg.id_requester AS requester_id,
  LTRIM(RTRIM(ru.name)) AS requester,
  STUFF((SELECT N'', '' + LTRIM(RTRIM(u2.name))
           FROM user_process_category_request_general up2
           INNER JOIN [user] u2 ON u2.id = up2.id_user
          WHERE up2.id_process_category = pc.id
          FOR XML PATH(''''), TYPE).value(''.'', ''NVARCHAR(MAX)''), 1, 2, N'''') AS responsible,
  N'';'' + ISNULL((SELECT DISTINCT up3.id_user + N'';''
           FROM process_category_request_general pr3
           INNER JOIN user_process_category_request_general up3 ON up3.id_process_category = pr3.id_process_category
          WHERE pr3.id_request_general = rg.id
          FOR XML PATH(''''), TYPE).value(''.'', ''NVARCHAR(MAX)''), N'''') AS responsible_ids,
  ct.task AS current_task,
  COALESCE(LTRIM(RTRIM(au.name)), STUFF((SELECT N'', '' + LTRIM(RTRIM(u4.name))
           FROM user_task_request_general ut4
           INNER JOIN [user] u4 ON u4.id = ut4.id_user
          WHERE ut4.id_task = ct.id_task
          FOR XML PATH(''''), TYPE).value(''.'', ''NVARCHAR(MAX)''), 1, 2, N'''')) AS assignee,
  ct.id_assigned AS assignee_id,
  rg.created_at,
  rg.date_resolution AS resolved_at,
  DATEDIFF(day, rg.created_at, GETDATE()) AS age_days,
  CASE WHEN rg.date_resolution IS NULL THEN NULL ELSE DATEDIFF(day, rg.created_at, rg.date_resolution) END AS resolution_days,
  COALESCE(rg.sla_value, pc.sla_value) AS sla_value,
  CASE WHEN rg.sla_value IS NOT NULL THEN rg.sla_unit ELSE pc.sla_unit END AS sla_unit,
  pc.sla_warn_pct,
  (SELECT sp.paused_at, sp.resumed_at FROM request_sla_pause sp WHERE sp.id_request_general = rg.id FOR JSON PATH) AS sla_pauses
FROM requests_general rg
INNER JOIN company c ON c.id_company = rg.id_company
LEFT JOIN status_case sc ON sc.id_status_case = rg.status_req
LEFT JOIN [user] ru ON ru.id = rg.id_requester
OUTER APPLY (SELECT TOP 1 pr1.id_process_category FROM process_category_request_general pr1
              WHERE pr1.id_request_general = rg.id ORDER BY pr1.id) fp
LEFT JOIN process_category pc ON pc.id = fp.id_process_category
OUTER APPLY (SELECT TOP 1 trg.id_task, trg.id_assigned, LTRIM(RTRIM(tpc.task)) AS task
               FROM task_request_general trg
               INNER JOIN task_process_category tpc ON tpc.id = trg.id_task
              WHERE trg.id_request_general = rg.id AND trg.id_status = 4
              ORDER BY trg.id) ct
LEFT JOIN [user] au ON au.id = ct.id_assigned');

-- The read-only login of the SQL views builder may read the approved view (if it exists here).
IF DATABASE_PRINCIPAL_ID(N'kronos_views_ro') IS NOT NULL
  EXEC (N'GRANT SELECT ON dbo.vw_dashboard_my_requests TO kronos_views_ro');

-- Automatic validation: everything must exist, or nothing is kept.
IF OBJECT_ID(N'dbo.data_catalog_source', N'U') IS NULL
   OR OBJECT_ID(N'dbo.data_catalog_field', N'U') IS NULL
   OR OBJECT_ID(N'dbo.data_catalog_row_rule', N'U') IS NULL
   OR OBJECT_ID(N'dbo.data_catalog_change_log', N'U') IS NULL
   OR COL_LENGTH(N'dbo.data_source_access', N'can_view_sensitive') IS NULL
   OR COL_LENGTH(N'dbo.vw_dashboard_my_requests', N'responsible_ids') IS NULL
   OR COL_LENGTH(N'dbo.vw_dashboard_my_requests', N'sla_pauses') IS NULL
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53203, N'Validation failed: data catalog objects are missing. Nothing was changed.', 1;
END;

COMMIT TRANSACTION;

SELECT N'data catalog schema OK' AS result,
       (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.vw_dashboard_my_requests')) AS view_columns;
